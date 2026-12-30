/**
 * HTQL tables. Every table on a page gets:
 *  - column hide/show, resize and drag-to-reorder, saved per user (window.HTQL_PREFS + /api/prefs)
 *  - a horizontal scrollbar above the table when it overflows
 *  - "Xem thêm" for long lists
 * .htql-dt tables additionally get client-side sorting and group collapsing.
 * Opt out with data-no-cols on the <table>.
 */
(function () {
  var PAGE_SIZE = 50;
  var prefs = window.HTQL_PREFS || {};

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  function init() {
    var tables = Array.from(document.querySelectorAll(".body-wrapper table, .htql-dt table"));
    var seen = [];
    var index = 0;
    tables.forEach(function (table) {
      if (seen.indexOf(table) !== -1) return;
      seen.push(table);
      if (table.closest("[data-htql-modal]") || table.hasAttribute("data-no-cols")) return;
      setupTable(table, index++);
    });
    document.querySelectorAll(".htql-search-input[data-auto-width]").forEach(autoWidthInput);
    document.querySelectorAll(".htql-search-input[data-auto-search]").forEach(setupAutoSearch);
  }

  function setupAutoSearch(input) {
    var form = input.closest("form");
    if (!form) return;
    var timer = null;
    var lastSubmitted = input.value;

    function submitSearch() {
      if (input.value === lastSubmitted) return;
      lastSubmitted = input.value;
      form.classList.add("htql-search-pending");
      if (typeof form.requestSubmit === "function") form.requestSubmit();
      else form.submit();
    }

    input.addEventListener("input", function () {
      clearTimeout(timer);
      var delay = input.value === "" ? 0 : 350;
      timer = setTimeout(submitSearch, delay);
    });

    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        clearTimeout(timer);
        e.preventDefault();
        submitSearch();
      }
    });
  }

  function autoWidthInput(input) {
    var ph = input.getAttribute("placeholder") || "";
    var ch = Math.max(ph.length, 8);
    input.style.width = (ch + 4) + "ch";
  }

  function headerRowOf(table) {
    var explicit = table.querySelector("thead tr.htql-dt-header-row");
    if (explicit) return explicit;
    var rows = table.querySelectorAll("thead tr");
    return rows.length ? rows[rows.length - 1] : null;
  }

  function directRows(table) {
    return Array.from(table.querySelectorAll("tr")).filter(function (tr) {
      return tr.closest("table") === table;
    });
  }

  function tableKey(table, index) {
    var path = window.location.pathname
      .split("/")
      .map(function (part) {
        return /\d/.test(part) ? ":id" : part;
      })
      .join("/");
    return "cols:" + (table.getAttribute("data-table") || path + "#" + index);
  }

  /** Give every cell a stable original column index, splitting partial colspans. */
  function indexCells(table, headerRow, count) {
    directRows(table).forEach(function (tr) {
      if (tr.parentElement.tagName === "THEAD" && tr !== headerRow) return;
      var cells = Array.from(tr.children);
      if (cells.length === 1 && cells[0].colSpan >= count && count > 1) {
        tr.setAttribute("data-full-row", "1");
        return;
      }
      var ci = 0;
      cells.forEach(function (cell) {
        var span = cell.colSpan || 1;
        cell.colSpan = 1;
        cell.setAttribute("data-ci", ci++);
        var last = cell;
        for (var i = 1; i < span; i++) {
          var filler = document.createElement(cell.tagName);
          filler.className = cell.className;
          filler.setAttribute("data-ci", ci++);
          last.after(filler);
          last = filler;
        }
      });
    });
  }

  function setupTable(table, index) {
    var headerRow = headerRowOf(table);
    var tbody = table.querySelector("tbody");
    var sortable = !!table.closest(".htql-dt");
    var scroller = table.parentElement;

    setupTopScrollbar(table, scroller);
    if (tbody) setupLoadMore(table, scroller);
    if (sortable) setupGroupToggle(table);
    if (!headerRow || !tbody) return;

    var ths = Array.from(headerRow.children);
    if (ths.length < 3) return;
    indexCells(table, headerRow, ths.length);
    ths = Array.from(headerRow.children);

    var used = {};
    var columns = ths.map(function (th, i) {
      var label = (th.textContent || "").replace(/[▾▴]/g, "").trim();
      var key = th.getAttribute("data-col") || label || "#" + i;
      while (used[key]) key += "'";
      used[key] = true;
      return { index: i, key: key, label: label, fixed: !label, th: th };
    });

    var key = tableKey(table, index);
    var state = readState(key);
    var colgroup = ensureColgroup(table, columns.length);
    Array.from(colgroup.children).forEach(function (col, i) {
      col.setAttribute("data-ci", i);
    });

    var saveTimer = null;
    function save() {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(function () {
        var empty = !state.order.length && !state.hidden.length && !Object.keys(state.widths).length;
        var value = empty ? null : JSON.stringify(state);
        if (value === null) delete prefs[key];
        else prefs[key] = value;
        fetch("/api/prefs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: key, value: value }),
          keepalive: true,
        });
      }, 300);
    }

    function ordered() {
      if (!state.order.length) return columns.slice();
      var movable = columns
        .filter(function (c) { return !c.fixed; })
        .sort(function (a, b) {
          return position(a) - position(b) || a.index - b.index;
        });
      var next = 0;
      return columns.map(function (c) { return c.fixed ? c : movable[next++]; });
    }

    function position(column) {
      var i = state.order.indexOf(column.key);
      return i === -1 ? 1000 + column.index : i;
    }

    function apply() {
      var order = ordered();
      var hidden = columns.map(function (c) {
        return !c.fixed && state.hidden.indexOf(c.key) !== -1;
      });
      var visible = hidden.filter(function (h) { return !h; }).length;
      directRows(table).forEach(function (tr) {
        if (tr.hasAttribute("data-full-row")) {
          tr.children[0].colSpan = visible;
          return;
        }
        var byIndex = {};
        Array.from(tr.children).forEach(function (cell) {
          var ci = cell.getAttribute("data-ci");
          if (ci !== null) byIndex[ci] = cell;
        });
        order.forEach(function (c) {
          var cell = byIndex[c.index];
          if (!cell) return;
          cell.style.display = hidden[c.index] ? "none" : "";
          tr.appendChild(cell);
        });
      });

      var cols = {};
      Array.from(colgroup.children).forEach(function (col) {
        cols[col.getAttribute("data-ci")] = col;
      });
      var hasWidths = Object.keys(state.widths).length > 0;
      order.forEach(function (c) {
        var col = cols[c.index];
        col.style.display = hidden[c.index] ? "none" : "";
        colgroup.appendChild(col);
        var width = state.widths[c.key];
        setColWidth(c.th, col, width || 0);
      });
      table.classList.toggle("htql-sized", hasWidths);
      if (hasWidths) syncTableWidth(table, columns, state, hidden);
      else table.style.width = "";
    }

    /** Freeze current widths before the first manual resize so other columns do not jump. */
    function freezeWidths() {
      columns.forEach(function (c) {
        if (!state.widths[c.key] && c.th.offsetWidth) state.widths[c.key] = c.th.offsetWidth;
      });
    }

    columns.forEach(function (column) {
      var th = column.th;
      setupResize(th, table, {
        start: freezeWidths,
        move: function (width) {
          state.widths[column.key] = Math.max(32, Math.round(width));
          apply();
        },
        end: save,
      });
      if (!column.fixed) {
        setupDrag(th, column, function (dragged, target) {
          var keys = ordered()
            .filter(function (c) { return !c.fixed; })
            .map(function (c) { return c.key; });
          var from = keys.indexOf(dragged);
          var to = keys.indexOf(target);
          if (from === -1 || to === -1 || from === to) return;
          keys.splice(to, 0, keys.splice(from, 1)[0]);
          state.order = keys;
          apply();
          save();
        });
      }
    });

    buildMenu(table, scroller, {
      columns: function () {
        return ordered().filter(function (c) { return !c.fixed; });
      },
      isHidden: function (c) { return state.hidden.indexOf(c.key) !== -1; },
      toggle: function (c, show) {
        state.hidden = state.hidden.filter(function (k) { return k !== c.key; });
        if (!show) state.hidden.push(c.key);
        apply();
        save();
      },
      move: function (c, delta) {
        var keys = this.columns().map(function (x) { return x.key; });
        var from = keys.indexOf(c.key);
        var to = from + delta;
        if (to < 0 || to >= keys.length) return;
        keys.splice(to, 0, keys.splice(from, 1)[0]);
        state.order = keys;
        apply();
        save();
      },
      reset: function () {
        state = { order: [], hidden: [], widths: {} };
        columns.forEach(function (c) { c.th.style.width = c.th.style.minWidth = ""; });
        apply();
        save();
      },
    });

    apply();
    if (sortable) setupSort(table, headerRow, tbody);
  }

  function readState(key) {
    try {
      var s = JSON.parse(prefs[key] || "{}");
      return { order: s.order || [], hidden: s.hidden || [], widths: s.widths || {} };
    } catch (e) {
      return { order: [], hidden: [], widths: {} };
    }
  }

  function ensureColgroup(table, count) {
    var colgroup = table.querySelector("colgroup");
    if (!colgroup) {
      colgroup = document.createElement("colgroup");
      table.insertBefore(colgroup, table.firstChild);
    }
    while (colgroup.children.length < count) colgroup.appendChild(document.createElement("col"));
    while (colgroup.children.length > count) colgroup.removeChild(colgroup.lastChild);
    return colgroup;
  }

  function setColWidth(th, col, width) {
    var value = width ? width + "px" : "";
    col.style.width = value;
    if (value) th.style.width = th.style.minWidth = value;
  }

  function syncTableWidth(table, columns, state, hidden) {
    var total = 0;
    columns.forEach(function (c) {
      if (!hidden[c.index]) total += state.widths[c.key] || c.th.offsetWidth || 0;
    });
    if (total) table.style.width = total + "px";
  }

  function setupResize(th, table, handlers) {
    if (th.querySelector(".htql-dt-resize")) return;
    var handle = document.createElement("div");
    handle.className = "htql-dt-resize";
    handle.setAttribute("role", "separator");
    handle.setAttribute("aria-orientation", "vertical");
    handle.setAttribute("aria-label", "Đổi độ rộng cột");
    th.style.position = "relative";
    th.appendChild(handle);

    handle.addEventListener("click", function (e) { e.stopPropagation(); });
    handle.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      e.stopPropagation();
      handlers.start();
      var startX = e.clientX;
      var startW = th.offsetWidth;
      handle.classList.add("htql-dt-resizing");
      table.classList.add("htql-dt-col-resizing");

      function onMove(ev) {
        handlers.move(startW + ev.clientX - startX);
      }
      function onUp() {
        handle.classList.remove("htql-dt-resizing");
        table.classList.remove("htql-dt-col-resizing");
        document.removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerup", onUp);
        handlers.end();
      }
      document.addEventListener("pointermove", onMove);
      document.addEventListener("pointerup", onUp);
    });
  }

  function setupDrag(th, column, onDrop) {
    th.draggable = true;
    th.addEventListener("dragstart", function (e) {
      if (e.target.closest && e.target.closest(".htql-dt-resize")) return e.preventDefault();
      e.dataTransfer.setData("text/htql-col", column.key);
      e.dataTransfer.effectAllowed = "move";
    });
    th.addEventListener("dragover", function (e) {
      if (e.dataTransfer.types.indexOf("text/htql-col") !== -1) e.preventDefault();
    });
    th.addEventListener("drop", function (e) {
      var dragged = e.dataTransfer.getData("text/htql-col");
      if (!dragged) return;
      e.preventDefault();
      onDrop(dragged, column.key);
    });
  }

  function buildMenu(table, scroller, api) {
    var bar = document.createElement("div");
    bar.className = "htql-cols print:hidden";
    var button = document.createElement("button");
    button.type = "button";
    button.className = "htql-cols-btn";
    button.innerHTML = '<iconify-icon icon="solar:tuning-2-linear"></iconify-icon> Cột';
    var menu = document.createElement("div");
    menu.className = "htql-cols-menu hidden";
    bar.appendChild(button);
    bar.appendChild(menu);
    var anchor = scroller.previousElementSibling;
    if (!anchor || !anchor.classList.contains("htql-topscroll")) anchor = scroller;
    anchor.before(bar);

    function render() {
      menu.innerHTML = "";
      var list = api.columns();
      list.forEach(function (column, i) {
        var row = document.createElement("div");
        row.className = "htql-cols-row";
        var label = document.createElement("label");
        var check = document.createElement("input");
        check.type = "checkbox";
        check.checked = !api.isHidden(column);
        check.addEventListener("change", function () { api.toggle(column, check.checked); });
        label.appendChild(check);
        label.appendChild(document.createTextNode(" " + column.label));
        row.appendChild(label);
        [["↑", -1, "Đưa cột sang trái"], ["↓", 1, "Đưa cột sang phải"]].forEach(function (def) {
          var b = document.createElement("button");
          b.type = "button";
          b.textContent = def[0];
          b.title = def[2];
          b.disabled = i + def[1] < 0 || i + def[1] >= list.length;
          b.addEventListener("click", function () { api.move(column, def[1]); render(); });
          row.appendChild(b);
        });
        menu.appendChild(row);
      });
      var reset = document.createElement("button");
      reset.type = "button";
      reset.className = "htql-cols-reset";
      reset.textContent = "Mặc định";
      reset.addEventListener("click", function () { api.reset(); render(); });
      menu.appendChild(reset);
    }

    button.addEventListener("click", function (e) {
      e.stopPropagation();
      if (menu.classList.contains("hidden")) render();
      menu.classList.toggle("hidden");
    });
    menu.addEventListener("click", function (e) { e.stopPropagation(); });
    document.addEventListener("click", function () { menu.classList.add("hidden"); });
  }

  /* ── Scrollbar above the table ─────────────────────────── */
  function setupTopScrollbar(table, scroller) {
    var style = window.getComputedStyle(scroller);
    if (style.overflowX !== "auto" && style.overflowX !== "scroll") return;
    var top = document.createElement("div");
    top.className = "htql-topscroll print:hidden";
    var spacer = document.createElement("div");
    top.appendChild(spacer);
    scroller.before(top);
    function measure() {
      spacer.style.width = scroller.scrollWidth + "px";
      top.style.display = scroller.scrollWidth > scroller.clientWidth + 1 ? "" : "none";
    }
    top.addEventListener("scroll", function () {
      if (scroller.scrollLeft !== top.scrollLeft) scroller.scrollLeft = top.scrollLeft;
    });
    scroller.addEventListener("scroll", function () {
      if (top.scrollLeft !== scroller.scrollLeft) top.scrollLeft = scroller.scrollLeft;
    });
    if (window.ResizeObserver) {
      var observer = new ResizeObserver(measure);
      observer.observe(scroller);
      observer.observe(table);
    }
    measure();
  }

  /* ── "Xem thêm" ─────────────────────────────────────────── */
  function setupLoadMore(table, scroller) {
    var rows = directRows(table).filter(function (tr) {
      return tr.parentElement.tagName === "TBODY" && !tr.classList.contains("htql-dt-totals");
    });
    var grouped = rows.some(function (tr) { return tr.classList.contains("htql-dt-group-row"); });
    var units = [];
    rows.forEach(function (tr) {
      if (!grouped || tr.classList.contains("htql-dt-group-row") || !units.length) units.push([tr]);
      else units[units.length - 1].push(tr);
    });
    if (units.length <= PAGE_SIZE) return;
    var shown = PAGE_SIZE;
    var button = document.createElement("button");
    button.type = "button";
    button.className = "htql-more print:hidden";
    function render() {
      units.forEach(function (unit, i) {
        unit.forEach(function (tr) { tr.classList.toggle("htql-more-hidden", i >= shown); });
      });
      button.textContent = "Xem thêm (còn " + Math.max(0, units.length - shown) + ")";
      button.hidden = shown >= units.length;
    }
    button.addEventListener("click", function () {
      shown += PAGE_SIZE;
      render();
    });
    scroller.after(button);
    render();
  }

  /* ── Group row expand/collapse ─────────────────────────── */
  function setupGroupToggle(table) {
    table.querySelectorAll(".htql-dt-group-row").forEach(function (groupRow) {
      var groupId = groupRow.getAttribute("data-group-id");
      if (!groupId) return;

      function childRows() {
        return Array.from(table.querySelectorAll('tr[data-group="' + CSS.escape(groupId) + '"]'));
      }

      function setCollapsed(collapsed) {
        groupRow.setAttribute("data-collapsed", collapsed ? "true" : "false");
        groupRow.setAttribute("aria-expanded", collapsed ? "false" : "true");
        var toggle = groupRow.querySelector(".htql-dt-group-toggle");
        if (toggle) {
          toggle.innerHTML = collapsed ? "&#9654;" : "&#9660;";
          toggle.title = collapsed ? "Mở" : "Thu gọn";
        }
        childRows().forEach(function (tr) {
          tr.classList.toggle("htql-dt-child-hidden", collapsed);
        });
        syncCollapsedParam(table);
      }

      groupRow.addEventListener("click", function (e) {
        if (e.target.closest("input, a, button, label")) return;
        setCollapsed(groupRow.getAttribute("data-collapsed") !== "true");
      });
      groupRow.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setCollapsed(groupRow.getAttribute("data-collapsed") !== "true");
        }
      });
      groupRow.setAttribute("tabindex", "0");
    });
  }

  function syncCollapsedParam(table) {
    var inputs = document.querySelectorAll('input[name="collapsed"]');
    if (!inputs.length) return;
    var collapsed = [];
    table.querySelectorAll('.htql-dt-group-row[data-collapsed="true"]').forEach(function (row) {
      var id = row.getAttribute("data-group-id");
      if (id) collapsed.push(id);
    });
    var value = collapsed.join(",");
    inputs.forEach(function (inp) { inp.value = value; });
    var url = new URL(window.location.href);
    if (value) url.searchParams.set("collapsed", value);
    else url.searchParams.delete("collapsed");
    history.replaceState(null, "", url.toString());
  }

  /* ── Sort ────────────────────────────────────────────────── */
  function setupSort(table, headerRow, tbody) {
    var allRows = Array.from(tbody.querySelectorAll("tr:not(.htql-dt-totals)"));
    var groupRows = allRows.filter(function (tr) { return tr.classList.contains("htql-dt-group-row"); });
    var dataRows = allRows.filter(function (tr) { return !tr.classList.contains("htql-dt-group-row"); });
    var active = null;
    var dir = 0;

    headerRow.querySelectorAll("th.htql-dt-sortable").forEach(function (th) {
      th.addEventListener("click", function (e) {
        if (e.target.closest(".htql-dt-resize, a, button, input")) return;
        dir = active === th ? (dir === 1 ? -1 : dir === -1 ? 0 : 1) : 1;
        active = th;
        updateSortIcons(headerRow, th, dir);
        var colIdx = Array.from(headerRow.children).indexOf(th);
        var rows = dir === 0 ? dataRows : dataRows.slice().sort(function (a, b) {
          return compare(cellText(a, colIdx), cellText(b, colIdx)) * dir;
        });
        reattachRows(tbody, groupRows, rows);
      });
    });
  }

  function updateSortIcons(headerRow, th, dir) {
    headerRow.querySelectorAll(".htql-dt-sort-icon").forEach(function (icon) {
      var on = dir !== 0 && icon.closest("th") === th;
      icon.classList.toggle("active", on);
      icon.setAttribute(
        "icon",
        !on ? "solar:sort-vertical-linear" : dir === 1 ? "solar:sort-from-top-to-bottom-linear" : "solar:sort-from-bottom-to-top-linear",
      );
    });
  }

  function cellText(tr, colIdx) {
    var td = tr.children[colIdx];
    return td ? (td.getAttribute("data-sort") || td.textContent || "").trim() : "";
  }

  function compare(a, b) {
    if (/^\d{4}-\d{2}-\d{2}/.test(a) || /^\d{4}-\d{2}-\d{2}/.test(b)) return a.localeCompare(b);
    var aNum = Number(a.replace(/\s/g, ""));
    var bNum = Number(b.replace(/\s/g, ""));
    if (a && b && !isNaN(aNum) && !isNaN(bNum)) return aNum - bNum;
    return a.localeCompare(b, "vi", { numeric: true });
  }

  function reattachRows(tbody, groupRows, dataRows) {
    var totalsRow = tbody.querySelector("tr.htql-dt-totals");
    var last = new Map();
    groupRows.forEach(function (gr) {
      tbody.appendChild(gr);
      last.set(gr.getAttribute("data-group-id"), gr);
    });
    dataRows.forEach(function (dr) {
      var gid = dr.getAttribute("data-group");
      var after = gid && last.get(gid);
      if (after) {
        after.after(dr);
        last.set(gid, dr);
      } else {
        tbody.appendChild(dr);
      }
    });
    if (totalsRow) tbody.appendChild(totalsRow);
  }
})();
