/**
 * Weekly & Monthly Receipt Settlement analytics, thermal receipt DOM rendering,
 * and HTML5 Canvas PNG export.
 */

(function (BiteMap) {
  "use strict";

  const { getRatingMeta } = BiteMap.ratings;

  const SOLO_PATTERN = /^(solo|alone|myself|me)$/i;
  const MONTH_NAMES = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function toIsoDate(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function toDotDate(date, includeYear = true) {
    const mmdd = `${pad2(date.getMonth() + 1)}.${pad2(date.getDate())}`;
    return includeYear ? `${date.getFullYear()}.${mmdd}` : mmdd;
  }

  function getIsoWeekNumber(date) {
    const tmp = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const dayNum = tmp.getUTCDay() || 7;
    tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
    return {
      year: tmp.getUTCFullYear(),
      week: Math.ceil(((tmp - yearStart) / 86400000 + 1) / 7),
    };
  }

  /**
   * Compute start/end calendar bounds and labels for a week or month offset (0 = current).
   */
  function getPeriodInfo(periodType, offset = 0) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    if (periodType === "month") {
      const start = new Date(today.getFullYear(), today.getMonth() + offset, 1);
      const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
      const periodCode = `BM-${start.getFullYear()}-${pad2(start.getMonth() + 1)}`;
      const rangeText = `${toDotDate(start, true)} - ${toDotDate(end, false)}`;

      let stepLabel = `${MONTH_NAMES[start.getMonth()]} ${start.getFullYear()}`;
      if (offset === 0) stepLabel = "This Month";
      else if (offset === -1) stepLabel = "Last Month";

      return {
        periodType: "month",
        offset,
        startIso: toIsoDate(start),
        endIso: toIsoDate(end),
        rangeText,
        periodTitle: offset === 0 ? "THIS MONTH" : `${MONTH_NAMES[start.getMonth()].toUpperCase()} ${start.getFullYear()}`,
        stepLabel,
        periodCode,
      };
    }

    // Weekly (Monday through Sunday)
    const dayOfWeek = today.getDay(); // 0=Sun..6=Sat
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const start = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() + diffToMonday + offset * 7
    );
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    const isoWeek = getIsoWeekNumber(start);
    const periodCode = `BM-${isoWeek.year}-W${pad2(isoWeek.week)}`;
    const sameYear = start.getFullYear() === end.getFullYear();
    const rangeText = `${toDotDate(start, true)} - ${toDotDate(end, !sameYear)}`;

    let stepLabel = `W${pad2(isoWeek.week)}`;
    if (offset === 0) stepLabel = "This Week";
    else if (offset === -1) stepLabel = "Last Week";

    return {
      periodType: "week",
      offset,
      startIso: toIsoDate(start),
      endIso: toIsoDate(end),
      rangeText,
      periodTitle: offset === 0 ? "THIS WEEK" : `WEEK ${pad2(isoWeek.week)}, ${isoWeek.year}`,
      stepLabel,
      periodCode,
    };
  }

  function isSoloCompanion(companionText) {
    const trimmed = String(companionText || "").trim();
    return !trimmed || SOLO_PATTERN.test(trimmed);
  }

  function extractCompanions(companionText) {
    if (isSoloCompanion(companionText)) return [];
    return String(companionText)
      .split(/[,&/]+|\band\b/i)
      .map((part) => part.trim())
      .filter((part) => part.length > 0 && !SOLO_PATTERN.test(part));
  }

  function generateBarcodePattern(seedText) {
    const bars = [];
    let seed = 0;
    for (let i = 0; i < seedText.length; i += 1) {
      seed = (seed * 33 + seedText.charCodeAt(i)) >>> 0;
    }
    for (let i = 0; i < 42; i += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const width = (seed % 3) + 1; // 1px, 2px, or 3px
      const gap = ((seed >>> 3) % 2) + 1;
      bars.push({ width, gap });
    }
    return bars;
  }

  function buildDynamicNote({ totalMeals, avgRating, togetherPct, topCompanion }) {
    if (totalMeals === 0) {
      return "No meals logged in this period yet. Tap the map to start!";
    }
    if (avgRating >= 4.5 && togetherPct >= 60 && topCompanion && !topCompanion.isSoloFallback) {
      return `Unbeatable eats and great vibes—especially with ${topCompanion.name}!`;
    }
    if (avgRating >= 4.5 && togetherPct < 40) {
      return "Solo culinary explorer with an impeccable palate!";
    }
    if (avgRating >= 4.2) {
      return "A delicious stretch of standout bites across your map!";
    }
    if (avgRating >= 3.3) {
      return "Steady dining adventures with plenty of solid spots logged.";
    }
    return "Every meal is a clue—here's to even tastier finds ahead!";
  }

  /**
   * Compute full receipt settlement stats for a given period and meal array.
   */
  function computeReceiptData(meals, { periodType = "week", offset = 0, username = "guest" } = {}) {
    const period = getPeriodInfo(periodType, offset);
    const periodMeals = (meals || []).filter((meal) => {
      const d = String(meal.eaten_at || "").slice(0, 10);
      return d >= period.startIso && d <= period.endIso;
    });

    const totalMeals = periodMeals.length;
    const receiptNumber = `#${period.periodCode}-${String(totalMeals).padStart(4, "0")}`;

    let ratingSum = 0;
    let soloCount = 0;
    let togetherCount = 0;
    const moodCounts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    const spotMap = new Map();
    const companionMap = new Map();

    for (const meal of periodMeals) {
      const rating = Math.min(5, Math.max(1, Number(meal.rating) || 3));
      ratingSum += rating;
      moodCounts[rating] += 1;

      const companions = extractCompanions(meal.companion);
      if (companions.length === 0) {
        soloCount += 1;
      } else {
        togetherCount += 1;
        for (const person of companions) {
          const key = person.toLowerCase();
          const prev = companionMap.get(key) || {
            name: person,
            count: 0,
            latestDate: "",
          };
          prev.count += 1;
          if (String(meal.eaten_at || "") >= prev.latestDate) {
            prev.name = person;
            prev.latestDate = String(meal.eaten_at || "");
          }
          companionMap.set(key, prev);
        }
      }

      const rawName = String(meal.name || "Untitled Meal").trim();
      const spotKey = rawName.toLowerCase();
      const prevSpot = spotMap.get(spotKey) || {
        name: rawName,
        count: 0,
        ratingSum: 0,
        latestDate: "",
      };
      prevSpot.count += 1;
      prevSpot.ratingSum += rating;
      if (String(meal.eaten_at || "") >= prevSpot.latestDate) {
        prevSpot.name = rawName;
        prevSpot.latestDate = String(meal.eaten_at || "");
      }
      spotMap.set(spotKey, prevSpot);
    }

    const avgRating = totalMeals > 0 ? ratingSum / totalMeals : 0;
    const avgRatingText = totalMeals > 0 ? avgRating.toFixed(1) : "—";
    const avgEmoji = totalMeals > 0 ? getRatingMeta(Math.round(avgRating)).emoji : "🍽️";

    const soloPct = totalMeals > 0 ? Math.round((soloCount / totalMeals) * 100) : 0;
    const togetherPct = totalMeals > 0 ? 100 - soloPct : 0;

    const moodBreakdown = [5, 4, 3, 2, 1].map((val) => {
      const meta = getRatingMeta(val);
      return {
        rating: val,
        emoji: meta.emoji,
        label: meta.label.toUpperCase(),
        count: moodCounts[val],
      };
    });

    const topSpots = Array.from(spotMap.values())
      .map((s) => ({
        ...s,
        avgRating: s.ratingSum / s.count,
      }))
      .sort((a, b) => {
        if (b.avgRating !== a.avgRating) return b.avgRating - a.avgRating;
        if (b.count !== a.count) return b.count - a.count;
        return b.latestDate.localeCompare(a.latestDate);
      })
      .slice(0, 3);

    const sortedCompanions = Array.from(companionMap.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return b.latestDate.localeCompare(a.latestDate);
    });

    const topCompanion =
      sortedCompanions.length > 0
        ? { ...sortedCompanions[0], isSoloFallback: false }
        : { name: "Solo Foodie", count: 0, isSoloFallback: true };

    const footerNote = buildDynamicNote({
      totalMeals,
      avgRating,
      togetherPct,
      topCompanion,
    });

    const barcodeBars = generateBarcodePattern(`${period.periodCode}-${receiptNumber}`);

    return {
      username: username || "guest",
      period,
      receiptNumber,
      totalMeals,
      avgRating,
      avgRatingText,
      avgEmoji,
      soloCount,
      togetherCount,
      soloPct,
      togetherPct,
      moodBreakdown,
      topSpots,
      topCompanion,
      footerNote,
      barcodeBars,
    };
  }

  function createRule() {
    const hr = document.createElement("hr");
    hr.className = "receipt-dashed-rule";
    return hr;
  }

  function createKvRow(label, value) {
    const row = document.createElement("div");
    row.className = "receipt-kv-row";

    const k = document.createElement("span");
    k.className = "receipt-kv-label";
    k.textContent = label;

    const v = document.createElement("span");
    v.className = "receipt-kv-value";
    v.textContent = value;

    row.appendChild(k);
    row.appendChild(v);
    return row;
  }

  /**
   * Render receipt DOM safely inside #receipt-body using textContent.
   */
  function renderReceiptDom(containerEl, data) {
    containerEl.innerHTML = "";

    // Header
    const header = document.createElement("div");
    header.className = "receipt-header-block";

    const storeTitle = document.createElement("h3");
    storeTitle.className = "receipt-store-title";
    storeTitle.textContent = "BITEMAP LITE SETTLEMENT";

    const accountLine = document.createElement("p");
    accountLine.className = "receipt-meta-line";
    accountLine.textContent = `ACCOUNT: @${data.username}`;

    const periodLine = document.createElement("p");
    periodLine.className = "receipt-meta-line";
    periodLine.textContent = `${data.period.periodTitle} (${data.period.rangeText})`;

    const receiptNoLine = document.createElement("p");
    receiptNoLine.className = "receipt-meta-line";
    receiptNoLine.textContent = `RECEIPT NO: ${data.receiptNumber}`;

    header.appendChild(storeTitle);
    header.appendChild(accountLine);
    header.appendChild(periodLine);
    header.appendChild(receiptNoLine);
    containerEl.appendChild(header);

    containerEl.appendChild(createRule());

    if (data.totalMeals === 0) {
      const emptyBox = document.createElement("div");
      emptyBox.className = "receipt-empty-box";

      const emptyTitle = document.createElement("p");
      emptyTitle.className = "receipt-empty-title";
      emptyTitle.textContent = "No meals logged in this period yet.";

      const emptyHint = document.createElement("p");
      emptyHint.className = "receipt-empty-hint";
      emptyHint.textContent =
        "Switch between This Week / This Month, browse previous periods with ◀, or tap the map to log a meal.";

      emptyBox.appendChild(emptyTitle);
      emptyBox.appendChild(emptyHint);
      containerEl.appendChild(emptyBox);
    } else {
      // Core Summary
      const summarySection = document.createElement("div");
      const summaryTitle = document.createElement("p");
      summaryTitle.className = "receipt-section-title";
      summaryTitle.textContent = "CORE SUMMARY";
      summarySection.appendChild(summaryTitle);

      summarySection.appendChild(createKvRow("TOTAL MEALS", String(data.totalMeals)));
      summarySection.appendChild(
        createKvRow("AVERAGE RATING", `${data.avgRatingText} / 5.0 ${data.avgEmoji}`)
      );
      summarySection.appendChild(
        createKvRow("DINING RATIO", `Solo ${data.soloPct}% / Together ${data.togetherPct}%`)
      );
      containerEl.appendChild(summarySection);

      containerEl.appendChild(createRule());

      // Mood Breakdown
      const moodSection = document.createElement("div");
      const moodTitle = document.createElement("p");
      moodTitle.className = "receipt-section-title";
      moodTitle.textContent = "MOOD BREAKDOWN";
      moodSection.appendChild(moodTitle);

      for (const item of data.moodBreakdown) {
        const row = document.createElement("div");
        row.className = "receipt-item-row";

        const left = document.createElement("span");
        left.className = "receipt-item-name";
        left.textContent = `${item.emoji} ${item.label}`;

        const dots = document.createElement("span");
        dots.className = "receipt-item-dots";
        dots.setAttribute("aria-hidden", "true");

        const qty = document.createElement("span");
        qty.className = "receipt-item-qty";
        qty.textContent = `x ${item.count}`;

        row.appendChild(left);
        row.appendChild(dots);
        row.appendChild(qty);
        moodSection.appendChild(row);
      }
      containerEl.appendChild(moodSection);

      containerEl.appendChild(createRule());

      // Highlights & Social
      const highlightsSection = document.createElement("div");
      const highlightsTitle = document.createElement("p");
      highlightsTitle.className = "receipt-section-title";
      highlightsTitle.textContent = "HIGHLIGHTS & SOCIAL";
      highlightsSection.appendChild(highlightsTitle);

      data.topSpots.forEach((spot, index) => {
        const spotRow = document.createElement("div");
        spotRow.className = "receipt-spot-row";

        const spotName = document.createElement("span");
        spotName.className = "receipt-spot-name";
        spotName.textContent = `${index + 1}. ${spot.name}`;

        const spotEmoji = getRatingMeta(Math.round(spot.avgRating)).emoji;
        const spotMeta = document.createElement("span");
        spotMeta.className = "receipt-spot-meta";
        spotMeta.textContent = `${spotEmoji} ${spot.avgRating.toFixed(1)} (${spot.count}x)`;

        spotRow.appendChild(spotName);
        spotRow.appendChild(spotMeta);
        highlightsSection.appendChild(spotRow);
      });

      const companionValue = data.topCompanion.isSoloFallback
        ? "Solo Foodie"
        : `${data.topCompanion.name} (${data.topCompanion.count} ${
            data.topCompanion.count === 1 ? "meal" : "meals"
          })`;
      highlightsSection.appendChild(createKvRow("TOP COMPANION", companionValue));
      containerEl.appendChild(highlightsSection);
    }

    containerEl.appendChild(createRule());

    // Footer Note
    const noteBox = document.createElement("p");
    noteBox.className = "receipt-note-box";
    noteBox.textContent = `"${data.footerNote}"`;
    containerEl.appendChild(noteBox);

    // Decorative Barcode
    const barcodeWrap = document.createElement("div");
    barcodeWrap.className = "receipt-barcode-wrap";
    barcodeWrap.setAttribute("aria-hidden", "true");

    const barcodeEl = document.createElement("div");
    barcodeEl.className = "receipt-barcode";
    for (const bar of data.barcodeBars) {
      const span = document.createElement("span");
      span.className = "receipt-bar";
      span.style.width = `${bar.width}px`;
      span.style.marginRight = `${bar.gap}px`;
      barcodeEl.appendChild(span);
    }

    const codeLabel = document.createElement("span");
    codeLabel.className = "receipt-barcode-code";
    codeLabel.textContent = data.period.periodCode;

    barcodeWrap.appendChild(barcodeEl);
    barcodeWrap.appendChild(codeLabel);
    containerEl.appendChild(barcodeWrap);
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    const words = String(text).split(/\s+/);
    const lines = [];
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  /**
   * Render the thermal receipt to an HTML5 Canvas and trigger PNG download.
   */
  function downloadReceiptPng(data) {
    const width = 420;
    const padX = 24;
    const innerW = width - padX * 2;
    const toothW = 14;
    const toothH = 10;
    const monoFont = '"Courier New", Courier, monospace';

    // Measure dynamic height before drawing
    const measureCanvas = document.createElement("canvas");
    const mCtx = measureCanvas.getContext("2d");
    mCtx.font = `italic 12px ${monoFont}`;
    const noteLines = wrapCanvasText(mCtx, `"${data.footerNote}"`, innerW - 12);

    let estHeight = 145; // top tooth + header
    if (data.totalMeals === 0) {
      estHeight += 110;
    } else {
      estHeight += 96; // core summary
      estHeight += 145; // mood breakdown (5 rows + divider)
      estHeight += 72 + data.topSpots.length * 22; // highlights + companion
    }
    estHeight += noteLines.length * 18 + 115; // note + barcode + bottom tooth

    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = estHeight * scale;

    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);

    // Outer subtle background
    ctx.fillStyle = "#ece7df";
    ctx.fillRect(0, 0, width, estHeight);

    // Paper silhouette with zig-zag top and bottom edges
    const paperX = 14;
    const paperW = width - paperX * 2;
    const paperTop = 14;
    const paperBottom = estHeight - 14;

    ctx.save();
    ctx.shadowColor = "rgba(15, 23, 32, 0.18)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = "#fffdf8";
    ctx.beginPath();
    ctx.moveTo(paperX, paperTop + toothH);
    for (let x = paperX; x < paperX + paperW; x += toothW) {
      const mid = Math.min(x + toothW / 2, paperX + paperW);
      const next = Math.min(x + toothW, paperX + paperW);
      ctx.lineTo(mid, paperTop);
      ctx.lineTo(next, paperTop + toothH);
    }
    ctx.lineTo(paperX + paperW, paperBottom - toothH);
    for (let x = paperX + paperW; x > paperX; x -= toothW) {
      const mid = Math.max(x - toothW / 2, paperX);
      const prev = Math.max(x - toothW, paperX);
      ctx.lineTo(mid, paperBottom);
      ctx.lineTo(prev, paperBottom - toothH);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    const contentX = paperX + 18;
    const contentW = paperW - 36;
    let y = paperTop + toothH + 26;

    function drawDashedRule(currY) {
      ctx.save();
      ctx.strokeStyle = "#9ca3af";
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(contentX, currY);
      ctx.lineTo(contentX + contentW, currY);
      ctx.stroke();
      ctx.restore();
    }

    function drawKv(label, value, currY) {
      ctx.font = `12px ${monoFont}`;
      ctx.fillStyle = "#4b5563";
      ctx.textAlign = "left";
      ctx.fillText(label, contentX, currY);

      ctx.font = `bold 12px ${monoFont}`;
      ctx.fillStyle = "#1d232a";
      ctx.textAlign = "right";
      ctx.fillText(value, contentX + contentW, currY);
    }

    // Header
    ctx.textAlign = "center";
    ctx.fillStyle = "#1d232a";
    ctx.font = `bold 16px ${monoFont}`;
    ctx.fillText("BITEMAP LITE SETTLEMENT", width / 2, y);
    y += 18;

    ctx.font = `11.5px ${monoFont}`;
    ctx.fillStyle = "#4b5563";
    ctx.fillText(`ACCOUNT: @${data.username}`, width / 2, y);
    y += 16;
    ctx.fillText(`${data.period.periodTitle} (${data.period.rangeText})`, width / 2, y);
    y += 16;
    ctx.fillText(`RECEIPT NO: ${data.receiptNumber}`, width / 2, y);
    y += 16;

    drawDashedRule(y);
    y += 22;

    if (data.totalMeals === 0) {
      ctx.textAlign = "center";
      ctx.font = `bold 13px ${monoFont}`;
      ctx.fillStyle = "#1d232a";
      ctx.fillText("No meals logged in this period yet.", width / 2, y + 10);
      y += 32;
      ctx.font = `11.5px ${monoFont}`;
      ctx.fillStyle = "#4b5563";
      ctx.fillText("Tap the map or switch periods to explore.", width / 2, y);
      y += 28;
    } else {
      // Core Summary
      ctx.textAlign = "left";
      ctx.font = `bold 11.5px ${monoFont}`;
      ctx.fillStyle = "#374151";
      ctx.fillText("CORE SUMMARY", contentX, y);
      y += 18;

      drawKv("TOTAL MEALS", String(data.totalMeals), y);
      y += 18;
      drawKv("AVERAGE RATING", `${data.avgRatingText} / 5.0 ${data.avgEmoji}`, y);
      y += 18;
      drawKv("DINING RATIO", `Solo ${data.soloPct}% / Together ${data.togetherPct}%`, y);
      y += 14;

      drawDashedRule(y);
      y += 22;

      // Mood Breakdown
      ctx.textAlign = "left";
      ctx.font = `bold 11.5px ${monoFont}`;
      ctx.fillStyle = "#374151";
      ctx.fillText("MOOD BREAKDOWN", contentX, y);
      y += 18;

      for (const item of data.moodBreakdown) {
        const leftText = `${item.emoji} ${item.label}`;
        const rightText = `x ${item.count}`;

        ctx.font = `12px ${monoFont}`;
        ctx.fillStyle = "#1d232a";
        ctx.textAlign = "left";
        ctx.fillText(leftText, contentX, y);

        ctx.font = `bold 12px ${monoFont}`;
        ctx.textAlign = "right";
        ctx.fillText(rightText, contentX + contentW, y);

        const leftW = ctx.measureText(leftText).width;
        const rightW = ctx.measureText(rightText).width;
        const dotStart = contentX + leftW + 8;
        const dotEnd = contentX + contentW - rightW - 8;
        if (dotEnd > dotStart) {
          ctx.save();
          ctx.strokeStyle = "#9ca3af";
          ctx.lineWidth = 1.2;
          ctx.setLineDash([1.5, 4]);
          ctx.beginPath();
          ctx.moveTo(dotStart, y - 3);
          ctx.lineTo(dotEnd, y - 3);
          ctx.stroke();
          ctx.restore();
        }
        y += 20;
      }

      y += 2;
      drawDashedRule(y);
      y += 22;

      // Highlights & Social
      ctx.textAlign = "left";
      ctx.font = `bold 11.5px ${monoFont}`;
      ctx.fillStyle = "#374151";
      ctx.fillText("HIGHLIGHTS & SOCIAL", contentX, y);
      y += 18;

      data.topSpots.forEach((spot, idx) => {
        const emoji = getRatingMeta(Math.round(spot.avgRating)).emoji;
        const rightStr = `${emoji} ${spot.avgRating.toFixed(1)} (${spot.count}x)`;
        ctx.font = `bold 11.5px ${monoFont}`;
        const rightW = ctx.measureText(rightStr).width;

        let nameStr = `${idx + 1}. ${spot.name}`;
        ctx.font = `12px ${monoFont}`;
        const maxNameW = contentW - rightW - 10;
        while (ctx.measureText(nameStr).width > maxNameW && nameStr.length > 4) {
          nameStr = `${nameStr.slice(0, -4)}...`;
        }

        ctx.fillStyle = "#1d232a";
        ctx.textAlign = "left";
        ctx.fillText(nameStr, contentX, y);

        ctx.font = `bold 11.5px ${monoFont}`;
        ctx.textAlign = "right";
        ctx.fillText(rightStr, contentX + contentW, y);
        y += 20;
      });

      const companionValue = data.topCompanion.isSoloFallback
        ? "Solo Foodie"
        : `${data.topCompanion.name} (${data.topCompanion.count} ${
            data.topCompanion.count === 1 ? "meal" : "meals"
          })`;
      y += 2;
      drawKv("TOP COMPANION", companionValue, y);
      y += 16;
    }

    drawDashedRule(y);
    y += 20;

    // Footer Note
    ctx.textAlign = "center";
    ctx.font = `italic 12px ${monoFont}`;
    ctx.fillStyle = "#1f2933";
    for (const line of noteLines) {
      ctx.fillText(line, width / 2, y);
      y += 17;
    }
    y += 6;

    // Barcode
    let totalBarW = 0;
    for (const bar of data.barcodeBars) {
      totalBarW += bar.width + bar.gap;
    }
    let barX = (width - totalBarW) / 2;
    ctx.fillStyle = "#1d232a";
    for (const bar of data.barcodeBars) {
      ctx.fillRect(barX, y, bar.width, 34);
      barX += bar.width + bar.gap;
    }
    y += 48;

    ctx.font = `11px ${monoFont}`;
    ctx.fillStyle = "#374151";
    ctx.textAlign = "center";
    ctx.fillText(data.period.periodCode, width / 2, y);

    // Download PNG
    const url = canvas.toDataURL("image/png");
    const link = document.createElement("a");
    link.href = url;
    link.download = `bitemap-receipt-${data.period.periodCode.toLowerCase()}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  function createReceiptModalController({ getMeals, getUsername, onDownloaded }) {
    const backdropEl = document.getElementById("receipt-modal-backdrop");
    const tabWeekBtn = document.getElementById("receipt-tab-week");
    const tabMonthBtn = document.getElementById("receipt-tab-month");
    const prevBtn = document.getElementById("receipt-prev-btn");
    const nextBtn = document.getElementById("receipt-next-btn");
    const stepLabelEl = document.getElementById("receipt-step-label");
    const closeBtn = document.getElementById("receipt-close-btn");
    const receiptBodyEl = document.getElementById("receipt-body");
    const downloadBtn = document.getElementById("receipt-download-btn");

    let periodType = "week";
    let offset = 0;
    let currentData = null;
    let returnFocusEl = null;

    function refresh() {
      const meals = getMeals ? getMeals() : [];
      const username = getUsername ? getUsername() : "guest";
      currentData = computeReceiptData(meals, { periodType, offset, username });

      const isWeek = periodType === "week";
      tabWeekBtn.classList.toggle("is-active", isWeek);
      tabWeekBtn.setAttribute("aria-selected", isWeek ? "true" : "false");
      tabMonthBtn.classList.toggle("is-active", !isWeek);
      tabMonthBtn.setAttribute("aria-selected", !isWeek ? "true" : "false");

      stepLabelEl.textContent = currentData.period.stepLabel;
      nextBtn.disabled = offset >= 0;

      renderReceiptDom(receiptBodyEl, currentData);
    }

    function open(triggerEl = null) {
      returnFocusEl = triggerEl || document.activeElement;
      periodType = "week";
      offset = 0;
      backdropEl.hidden = false;
      backdropEl.removeAttribute("hidden");
      backdropEl.classList.add("is-open");

      try {
        refresh();
      } catch (err) {
        receiptBodyEl.innerHTML = "";
        const errBox = document.createElement("div");
        errBox.className = "receipt-empty-box";
        const errTitle = document.createElement("p");
        errTitle.className = "receipt-empty-title";
        errTitle.textContent = "Unable to build receipt summary.";
        const errHint = document.createElement("p");
        errHint.className = "receipt-empty-hint";
        errHint.textContent = err && err.message ? err.message : "Unexpected error.";
        errBox.appendChild(errTitle);
        errBox.appendChild(errHint);
        receiptBodyEl.appendChild(errBox);
      }

      closeBtn.focus();
    }

    function close() {
      backdropEl.classList.remove("is-open");
      backdropEl.hidden = true;
      backdropEl.setAttribute("hidden", "");
      if (returnFocusEl && typeof returnFocusEl.focus === "function") {
        if (document.body.contains(returnFocusEl)) {
          returnFocusEl.focus();
        }
      }
      returnFocusEl = null;
    }

    function isOpen() {
      return !backdropEl.hidden || backdropEl.classList.contains("is-open");
    }

    tabWeekBtn.addEventListener("click", () => {
      periodType = "week";
      offset = 0;
      refresh();
    });

    tabMonthBtn.addEventListener("click", () => {
      periodType = "month";
      offset = 0;
      refresh();
    });

    prevBtn.addEventListener("click", () => {
      offset -= 1;
      refresh();
    });

    nextBtn.addEventListener("click", () => {
      if (offset < 0) {
        offset += 1;
        refresh();
      }
    });

    closeBtn.addEventListener("click", close);
    backdropEl.addEventListener("click", (event) => {
      if (event.target === backdropEl) {
        close();
      }
    });

    downloadBtn.addEventListener("click", () => {
      if (!currentData) return;
      downloadReceiptPng(currentData);
      if (onDownloaded) onDownloaded(currentData);
    });

    return {
      open,
      close,
      isOpen,
      refresh,
    };
  }

  BiteMap.receipt = {
    getPeriodInfo,
    computeReceiptData,
    createReceiptModalController,
  };
})((window.BiteMap = window.BiteMap || {}));
