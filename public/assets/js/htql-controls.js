/**
 * Shared replacements for browser-default controls: date, month, time, select,
 * number stepper, file picker and the alert / confirm / prompt dialogs.
 * The original element stays in the DOM as the source of truth, so names, submitted
 * values, `.value`, form.reset() and input/change listeners keep working.
 * Checkboxes and radios are restyled in htql-controls.css only.
 */
(function () {
  var SELECTOR =
    'input[type="date"], input[type="month"], input[type="time"], input[type="number"], input[type="file"], select';
  var LAYOUT_CLASS = /^(?:(?:sm|md|lg|xl|2xl):)?-?(?:w-|min-w-|max-w-|flex-(?:1|auto|none)$|shrink|grow|col-span-|self-|order-|m[trblxy]?-)/;
  var DATE_KINDS = { date: true, month: true, time: true };
  var WEEKDAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
  var SEARCH_FROM = 9;
  var openPopup = null;
  var seq = 0;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(className, text, label) {
    var b = el("button", className, text);
    b.type = "button";
    if (label) {
      b.setAttribute("aria-label", label);
      b.title = label;
    }
    return b;
  }

  function icon(name) {
    var i = el("span", "hc-icon hc-icon-" + name);
    i.setAttribute("aria-hidden", "true");
    return i;
  }

  function pad(n) {
    return (n < 10 ? "0" : "") + n;
  }

  function fold(s) {
    return String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/gi, "d")
      .replace(/ł/gi, "l")
      .toLowerCase();
  }

  function emit(native, types) {
    types.forEach(function (type) {
      native.dispatchEvent(new Event(type, { bubbles: true }));
    });
  }

  /** Events of the visible proxy must not reach page listeners; only the native element speaks. */
  function isolate(proxy) {
    ["input", "change"].forEach(function (type) {
      proxy.addEventListener(type, function (e) {
        e.stopPropagation();
      });
    });
  }

  function hookProperties(native, names, onSet) {
    var proto = Object.getPrototypeOf(native);
    names.forEach(function (name) {
      var desc = Object.getOwnPropertyDescriptor(proto, name);
      if (!desc || !desc.set) return;
      Object.defineProperty(native, name, {
        configurable: true,
        enumerable: true,
        get: function () {
          return desc.get.call(native);
        },
        set: function (v) {
          desc.set.call(native, v);
          onSet();
        },
      });
    });
  }

  function watch(native, options, onChange) {
    new MutationObserver(onChange).observe(native, options);
  }

  /** Put a wrapper where the native element was; layout utilities move to the wrapper. */
  function wrap(native, kind) {
    var moved = [];
    var kept = [];
    Array.from(native.classList).forEach(function (c) {
      (LAYOUT_CLASS.test(c) ? moved : kept).push(c);
    });
    var sized = moved.some(function (c) {
      return /(^|:)w-/.test(c) && !/w-full$/.test(c);
    });
    var block = !sized && native.matches(".form-control, .htql-inline-input, .w-full");
    var wrapper = el("span", "hc hc-" + kind + (block ? " hc-block" : "") + (moved.length ? " " + moved.join(" ") : ""));
    if (native.getAttribute("style")) wrapper.setAttribute("style", native.getAttribute("style"));
    native.parentNode.insertBefore(wrapper, native);
    return { wrapper: wrapper, classes: kept };
  }

  function hideNative(native) {
    native.classList.add("hc-native");
    native.tabIndex = -1;
    native.setAttribute("aria-hidden", "true");
  }

  /* ── Popup ──────────────────────────────────────────────── */

  function closePopup(refocus) {
    if (!openPopup) return;
    var p = openPopup;
    openPopup = null;
    p.node.remove();
    if (p.onClose) p.onClose();
    if (refocus && p.anchor.isConnected) p.anchor.focus({ preventScroll: true });
  }

  function place() {
    if (!openPopup) return;
    var anchor = openPopup.anchor;
    var node = openPopup.node;
    if (!anchor.isConnected || !anchor.getClientRects().length) return closePopup();
    var r = anchor.getBoundingClientRect();
    var vw = document.documentElement.clientWidth;
    var vh = window.innerHeight;
    if (openPopup.matchWidth) node.style.minWidth = r.width + "px";
    var width = node.offsetWidth;
    var height = node.offsetHeight;
    var top = r.bottom + 4;
    if (top + height > vh - 8 && r.top - height - 4 > 8) top = r.top - height - 4;
    node.style.top = Math.max(8, Math.min(top, vh - height - 8)) + "px";
    node.style.left = Math.max(8, Math.min(r.left, vw - width - 8)) + "px";
  }

  function showPopup(anchor, node, options) {
    closePopup();
    node.classList.add("hc-pop");
    (anchor.closest("dialog") || document.body).appendChild(node);
    openPopup = { anchor: anchor, node: node, onClose: options && options.onClose, matchWidth: options && options.matchWidth };
    node.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closePopup(true);
      } else if (e.key === "Tab") {
        closePopup(true);
      }
    });
    place();
  }

  document.addEventListener(
    "mousedown",
    function (e) {
      if (!openPopup) return;
      var wrapper = openPopup.anchor.closest(".hc");
      if (openPopup.node.contains(e.target) || (wrapper && wrapper.contains(e.target))) return;
      closePopup();
    },
    true,
  );
  document.addEventListener("scroll", function (e) {
    if (openPopup && !openPopup.node.contains(e.target)) place();
  }, true);
  window.addEventListener("resize", place);

  /* ── Date / month / time text formats ───────────────────── */

  function validDate(y, m, d) {
    var t = new Date(Date.UTC(y, m - 1, d));
    return y >= 1000 && y <= 9999 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  }

  function iso(y, m, d) {
    return y + "-" + pad(m) + "-" + pad(d);
  }

  function fullYear(y) {
    return y < 100 ? 2000 + y : y;
  }

  var FORMATS = {
    date: {
      placeholder: "dd/mm/yyyy",
      invalid: "Ngày không hợp lệ (dd/mm/yyyy)",
      show: function (v) {
        var p = v.split("-");
        return p.length === 3 ? p[2] + "/" + p[1] + "/" + p[0] : "";
      },
      parse: function (text) {
        var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
        var y, mo, d;
        if (m) {
          y = +m[1];
          mo = +m[2];
          d = +m[3];
        } else {
          m = /^(\d{1,2})[\/.\- ](\d{1,2})(?:[\/.\- ](\d{2}|\d{4}))?$/.exec(text) || /^(\d{2})(\d{2})(\d{2}|\d{4})?$/.exec(text);
          if (!m) return null;
          d = +m[1];
          mo = +m[2];
          y = m[3] ? fullYear(+m[3]) : new Date().getFullYear();
        }
        return validDate(y, mo, d) ? iso(y, mo, d) : null;
      },
    },
    month: {
      placeholder: "mm/yyyy",
      invalid: "Tháng không hợp lệ (mm/yyyy)",
      show: function (v) {
        var p = v.split("-");
        return p.length === 2 ? p[1] + "/" + p[0] : "";
      },
      parse: function (text) {
        var m = /^(\d{4})-(\d{1,2})$/.exec(text);
        var y, mo;
        if (m) {
          y = +m[1];
          mo = +m[2];
        } else {
          m = /^(\d{1,2})[\/.\- ]?(\d{4})$/.exec(text);
          if (!m) return null;
          mo = +m[1];
          y = +m[2];
        }
        return mo >= 1 && mo <= 12 ? y + "-" + pad(mo) : null;
      },
    },
    time: {
      placeholder: "hh:mm",
      invalid: "Giờ không hợp lệ (hh:mm)",
      show: function (v) {
        return v.slice(0, 5);
      },
      parse: function (text) {
        var m = /^(\d{1,2})\s*[:h.]\s*(\d{1,2})$/.exec(text) || /^(\d{1,2}?)(\d{2})$/.exec(text) || /^(\d{1,2})h?$/.exec(text);
        if (!m) return null;
        var h = +m[1];
        var min = m[2] === undefined ? 0 : +m[2];
        return h < 24 && min < 60 ? pad(h) + ":" + pad(min) : null;
      },
    },
  };

  /* ── Date, month and time fields ────────────────────────── */

  function todayIso() {
    var n = new Date();
    return iso(n.getFullYear(), n.getMonth() + 1, n.getDate());
  }

  function shiftDay(value, days, months) {
    var p = value.split("-").map(Number);
    if (months) {
      var first = new Date(Date.UTC(p[0], p[1] - 1 + months, 1));
      var last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
      return iso(first.getUTCFullYear(), first.getUTCMonth() + 1, Math.min(p[2], last));
    }
    var t = new Date(Date.UTC(p[0], p[1] - 1, p[2] + days));
    return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }

  function outOfRange(native, value) {
    return (native.min && value < native.min) || (native.max && value > native.max);
  }

  function navButton(text, label, onClick) {
    var b = button("hc-nav", text, label);
    b.addEventListener("click", onClick);
    return b;
  }

  function footer(native, pick, todayLabel, todayValue) {
    var foot = el("div", "hc-foot");
    var today = button("hc-link", todayLabel);
    today.disabled = outOfRange(native, todayValue);
    today.addEventListener("click", function () {
      pick(todayValue);
    });
    foot.appendChild(today);
    if (!native.required) {
      var clear = button("hc-link hc-link-muted", "Xóa");
      clear.addEventListener("click", function () {
        pick("");
      });
      foot.appendChild(clear);
    }
    return foot;
  }

  function calendar(native, anchor, pick) {
    var node = el("div", "hc-cal");
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-label", "Chọn ngày");
    var cursor = native.value || todayIso();
    if (native.min && cursor < native.min) cursor = native.min;
    if (native.max && cursor > native.max) cursor = native.max;
    var mode = "days";

    function render(focus) {
      node.textContent = "";
      var p = cursor.split("-").map(Number);
      var head = el("div", "hc-head");
      var title = button("hc-title", mode === "days" ? "Tháng " + p[1] + ", " + p[0] : "Năm " + p[0], "Chọn tháng, năm");
      title.addEventListener("click", function () {
        mode = mode === "days" ? "months" : "days";
        render(true);
      });
      var step = mode === "days" ? 1 : 12;
      head.appendChild(navButton("‹", mode === "days" ? "Tháng trước" : "Năm trước", function () {
        cursor = shiftDay(cursor, 0, -step);
        render();
      }));
      head.appendChild(title);
      head.appendChild(navButton("›", mode === "days" ? "Tháng sau" : "Năm sau", function () {
        cursor = shiftDay(cursor, 0, step);
        render();
      }));
      node.appendChild(head);

      var grid = el("div", mode === "days" ? "hc-days" : "hc-months");
      if (mode === "months") {
        for (var m = 1; m <= 12; m++) {
          (function (month) {
            var b = button("hc-cell" + (month === p[1] ? " hc-selected" : ""), "Th " + month);
            b.tabIndex = month === p[1] ? 0 : -1;
            b.addEventListener("click", function () {
              cursor = shiftDay(cursor, 0, month - p[1]);
              mode = "days";
              render(true);
            });
            grid.appendChild(b);
          })(m);
        }
      } else {
        WEEKDAYS.forEach(function (w) {
          grid.appendChild(el("span", "hc-weekday", w));
        });
        var first = iso(p[0], p[1], 1);
        var offset = (new Date(Date.UTC(p[0], p[1] - 1, 1)).getUTCDay() + 6) % 7;
        var day = shiftDay(first, -offset);
        var today = todayIso();
        for (var i = 0; i < 42; i++) {
          (function (value) {
            var other = +value.slice(5, 7) !== p[1];
            var b = button(
              "hc-cell" + (other ? " hc-other" : "") + (value === today ? " hc-today" : "") + (value === native.value ? " hc-selected" : ""),
              String(+value.slice(8, 10)),
            );
            b.dataset.value = value;
            b.setAttribute("aria-label", FORMATS.date.show(value));
            b.tabIndex = value === cursor ? 0 : -1;
            b.disabled = outOfRange(native, value);
            b.addEventListener("click", function () {
              pick(value);
            });
            grid.appendChild(b);
          })(day);
          day = shiftDay(day, 1);
        }
      }
      node.appendChild(grid);
      node.appendChild(footer(native, pick, "Hôm nay", todayIso()));
      if (focus) focusCursor();
      place();
    }

    function focusCursor() {
      var target = node.querySelector('.hc-cell[tabindex="0"]');
      if (target) target.focus({ preventScroll: true });
    }

    node.addEventListener("keydown", function (e) {
      if (!e.target.classList.contains("hc-cell") || mode !== "days") return;
      var p = cursor.split("-").map(Number);
      var weekday = (new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay() + 6) % 7;
      var moves = { ArrowLeft: [-1], ArrowRight: [1], ArrowUp: [-7], ArrowDown: [7], Home: [-weekday], End: [6 - weekday], PageUp: [0, -1], PageDown: [0, 1] };
      var move = moves[e.key];
      if (!move) return;
      e.preventDefault();
      cursor = shiftDay(cursor, move[0], move[1]);
      render(true);
    });
    node.addEventListener("mousedown", function (e) {
      e.preventDefault();
    });

    showPopup(anchor, node);
    render();
    return {
      focus: focusCursor,
      update: function () {
        if (native.value) cursor = native.value;
        mode = "days";
        render();
      },
    };
  }

  function monthPicker(native, anchor, pick) {
    var node = el("div", "hc-cal");
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-label", "Chọn tháng");
    var year = +(native.value || todayIso()).slice(0, 4);

    function render(focus) {
      node.textContent = "";
      var head = el("div", "hc-head");
      head.appendChild(navButton("‹", "Năm trước", function () {
        year--;
        render();
      }));
      head.appendChild(el("span", "hc-title", "Năm " + year));
      head.appendChild(navButton("›", "Năm sau", function () {
        year++;
        render();
      }));
      node.appendChild(head);
      var grid = el("div", "hc-months");
      var current = native.value || todayIso().slice(0, 7);
      for (var m = 1; m <= 12; m++) {
        (function (value, month) {
          var b = button("hc-cell" + (value === native.value ? " hc-selected" : ""), "Th " + month);
          b.dataset.value = value;
          b.tabIndex = month === +current.slice(5, 7) ? 0 : -1;
          b.disabled = outOfRange(native, value);
          b.addEventListener("click", function () {
            pick(value);
          });
          grid.appendChild(b);
        })(year + "-" + pad(m), m);
      }
      node.appendChild(grid);
      node.appendChild(footer(native, pick, "Tháng này", todayIso().slice(0, 7)));
      if (focus) focusCursor();
      place();
    }

    function focusCursor() {
      var target = node.querySelector('.hc-cell[tabindex="0"]');
      if (target) target.focus({ preventScroll: true });
    }

    node.addEventListener("keydown", function (e) {
      var moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 };
      if (!e.target.classList.contains("hc-cell") || !moves[e.key]) return;
      e.preventDefault();
      var cells = Array.from(node.querySelectorAll(".hc-cell"));
      var next = cells[cells.indexOf(e.target) + moves[e.key]];
      if (next) next.focus({ preventScroll: true });
    });
    node.addEventListener("mousedown", function (e) {
      e.preventDefault();
    });

    showPopup(anchor, node);
    render();
    return {
      focus: focusCursor,
      update: function () {
        if (native.value) year = +native.value.slice(0, 4);
        render();
      },
    };
  }

  function timePicker(native, anchor, pick) {
    var node = el("div", "hc-time-pop");
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-label", "Chọn giờ");
    var cols = el("div", "hc-time-cols");
    node.appendChild(cols);
    var columns = [24, 60].map(function (count, col) {
      var list = el("div", "hc-time-col");
      list.setAttribute("aria-label", col ? "Phút" : "Giờ");
      for (var i = 0; i < count; i++) {
        var b = button("hc-cell", pad(i), (col ? "Phút " : "Giờ ") + pad(i));
        b.dataset.value = pad(i);
        list.appendChild(b);
      }
      list.addEventListener("click", function (e) {
        var cell = e.target.closest(".hc-cell");
        if (!cell) return;
        var parts = (native.value || "00:00").split(":");
        parts[col] = cell.dataset.value;
        pick(parts[0] + ":" + parts[1], col === 0);
        mark();
        if (col === 0) focusColumn(1);
      });
      cols.appendChild(list);
      return list;
    });
    var now = new Date();
    node.appendChild(footer(native, pick, "Bây giờ", pad(now.getHours()) + ":" + pad(now.getMinutes())));

    function mark(scroll) {
      var parts = (native.value || "").split(":");
      columns.forEach(function (list, col) {
        Array.from(list.children).forEach(function (cell, i) {
          var on = cell.dataset.value === parts[col];
          cell.classList.toggle("hc-selected", on);
          cell.tabIndex = on || (!parts[col] && i === 0) ? 0 : -1;
          if (on && scroll) list.scrollTop = cell.offsetTop - list.clientHeight / 2 + cell.offsetHeight / 2;
        });
      });
    }

    function focusColumn(col) {
      var cell = columns[col].querySelector('[tabindex="0"]');
      if (cell) cell.focus();
    }

    node.addEventListener("keydown", function (e) {
      var cell = e.target.closest(".hc-cell");
      if (!cell) return;
      var col = columns.indexOf(cell.parentNode);
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        var next = e.key === "ArrowUp" ? cell.previousElementSibling : cell.nextElementSibling;
        if (next) next.focus();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        focusColumn(e.key === "ArrowLeft" ? 0 : 1);
      }
    });
    node.addEventListener("mousedown", function (e) {
      e.preventDefault();
    });

    showPopup(anchor, node);
    mark(true);
    return {
      focus: function () {
        focusColumn(0);
      },
      update: function () {
        mark(true);
      },
    };
  }

  function enhanceDateLike(native) {
    var kind = native.getAttribute("type");
    var format = FORMATS[kind];
    var built = wrap(native, kind);
    var input = el("input", built.classes.join(" ") + " hc-input");
    input.type = "text";
    input.autocomplete = "off";
    input.placeholder = format.placeholder;
    // On touch screens the picker replaces the on-screen keyboard, which would cover it.
    input.inputMode = window.matchMedia("(pointer: coarse)").matches ? "none" : kind === "time" ? "text" : "numeric";
    input.setAttribute("aria-haspopup", "dialog");
    input.setAttribute("aria-label", native.getAttribute("aria-label") || labelText(native) || format.placeholder);
    var toggle = button("hc-toggle", null, kind === "time" ? "Chọn giờ" : kind === "month" ? "Chọn tháng" : "Chọn ngày");
    toggle.tabIndex = -1;
    toggle.appendChild(icon(kind === "time" ? "clock" : "calendar"));
    built.wrapper.appendChild(input);
    built.wrapper.appendChild(toggle);
    built.wrapper.appendChild(native);
    hideNative(native);
    // Read-only inputs are skipped by form validation, so the visible field carries it.
    // The caller's own readOnly state is kept in `locked`.
    var locked = native.readOnly;
    native.readOnly = true;
    Object.defineProperty(native, "readOnly", {
      configurable: true,
      get: function () {
        return locked;
      },
      set: function (v) {
        locked = !!v;
        sync();
      },
    });
    native.inert = true;
    isolate(input);
    var picker = null;
    var picking = false;

    function validate() {
      var text = input.value.trim();
      var value = text ? format.parse(text) : "";
      var message = "";
      if (value === null) message = format.invalid;
      else if (value && native.min && value < native.min) message = "Giá trị nhỏ nhất: " + format.show(native.min);
      else if (value && native.max && value > native.max) message = "Giá trị lớn nhất: " + format.show(native.max);
      else if (value && offStep(value)) message = "Giá trị không đúng bước cho phép";
      input.setCustomValidity(message);
    }

    function offStep(value) {
      if (!native.hasAttribute("step")) return false;
      var probe = native.cloneNode();
      probe.removeAttribute("readonly");
      probe.value = value;
      return probe.validity.stepMismatch;
    }

    function sync() {
      input.disabled = native.disabled;
      input.readOnly = locked;
      toggle.disabled = native.disabled || locked;
      input.required = native.required;
      if (picking) return;
      input.value = format.show(native.value);
      validate();
    }

    function setValue(value, keepText) {
      var changed = native.value !== value;
      picking = keepText;
      native.value = value;
      picking = false;
      validate();
      if (changed) emit(native, ["input", "change"]);
    }

    function commit() {
      var text = input.value.trim();
      var value = text ? format.parse(text) : "";
      if (value === null) {
        setValue("", true);
        return;
      }
      input.value = format.show(value);
      setValue(value, false);
    }

    function pick(value, keepOpen) {
      input.value = format.show(value);
      setValue(value, false);
      if (!keepOpen) closePopup(true);
    }

    function open() {
      if (native.disabled || locked || (openPopup && openPopup.anchor === input)) return;
      var build = kind === "time" ? timePicker : kind === "month" ? monthPicker : calendar;
      picker = build(native, input, pick);
    }

    input.addEventListener("click", open);
    toggle.addEventListener("mousedown", function (e) {
      e.preventDefault();
    });
    toggle.addEventListener("click", function () {
      if (openPopup && openPopup.anchor === input) closePopup(true);
      else {
        input.focus();
        open();
      }
    });
    input.addEventListener("input", function () {
      var value = format.parse(input.value.trim());
      validate();
      // A half-typed year such as "01/02/20" must not be committed yet.
      if (value && /\d{4}$|^\d{1,2}:\d{2}$/.test(input.value.trim())) {
        setValue(value, true);
        if (picker && openPopup && openPopup.anchor === input) picker.update();
      }
    });
    input.addEventListener("keydown", function (e) {
      var isOpen = openPopup && openPopup.anchor === input;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        commit();
        open();
        if (picker) picker.focus();
      } else if (e.key === "Enter") {
        commit();
        if (isOpen) {
          e.preventDefault();
          closePopup(true);
        }
      } else if (e.key === "Escape" && isOpen) {
        e.preventDefault();
        e.stopPropagation();
        closePopup(true);
      } else if (e.key === "Tab") {
        closePopup();
      }
    });
    input.addEventListener("blur", function () {
      commit();
      setTimeout(function () {
        if (openPopup && openPopup.anchor === input && !openPopup.node.contains(document.activeElement) && document.activeElement !== input) {
          closePopup();
        }
      }, 0);
    });
    native.focus = function (options) {
      input.focus(options);
    };

    hookProperties(native, ["value", "valueAsDate", "valueAsNumber", "defaultValue"], sync);
    watch(native, { attributes: true, attributeFilter: ["disabled", "required", "min", "max", "step", "value"] }, sync);
    native.__hcSync = sync;
    sync();
  }

  function labelText(native) {
    var label = (native.id && document.querySelector('label[for="' + CSS.escape(native.id) + '"]')) || native.closest("label");
    if (!label && native.parentElement) label = native.parentElement.querySelector(":scope > label");
    return label ? label.firstChild && label.firstChild.textContent.trim() : "";
  }

  /* ── Select ─────────────────────────────────────────────── */

  function enhanceSelect(native) {
    var built = wrap(native, "select");
    var listId = "hc-list-" + ++seq;
    var trigger = button(built.classes.join(" ") + " hc-select-btn");
    var label = el("span", "hc-select-label");
    trigger.appendChild(label);
    trigger.appendChild(icon("chevron"));
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    var name = native.getAttribute("aria-label") || labelText(native);
    built.wrapper.appendChild(trigger);
    built.wrapper.appendChild(native);
    hideNative(native);

    function sync() {
      var selected = native.options[native.selectedIndex];
      label.textContent = selected ? selected.textContent : "";
      trigger.disabled = native.disabled;
      trigger.setAttribute("aria-label", (name ? name + ": " : "") + label.textContent);
    }

    function choose(index) {
      var changed = native.selectedIndex !== index;
      closePopup(true);
      if (!changed) return;
      native.selectedIndex = index;
      emit(native, ["input", "change"]);
    }

    function open() {
      var node = el("div", "hc-list-pop");
      var list = el("ul", "hc-list");
      list.id = listId;
      list.setAttribute("role", "listbox");
      var search = null;
      if (native.options.length >= SEARCH_FROM) {
        search = el("input", "hc-search");
        search.type = "text";
        search.placeholder = "Gõ để tìm...";
        search.setAttribute("aria-label", "Tìm trong danh sách");
        search.setAttribute("aria-controls", listId);
        isolate(search);
        node.appendChild(search);
      }
      node.appendChild(list);

      function items() {
        return Array.from(list.querySelectorAll(".combobox-item:not([aria-disabled])"));
      }

      function render(filter) {
        list.textContent = "";
        var wanted = fold(filter);
        var group = null;
        Array.from(native.options).forEach(function (option, index) {
          if (wanted && fold(option.textContent).indexOf(wanted) === -1) return;
          var parent = option.parentNode.tagName === "OPTGROUP" ? option.parentNode : null;
          if (parent && parent !== group) list.appendChild(el("li", "hc-group", parent.label));
          group = parent;
          var selected = index === native.selectedIndex;
          var item = el("li", "combobox-item" + (selected ? " combobox-item-active" : ""), option.textContent);
          item.setAttribute("role", "option");
          item.setAttribute("aria-selected", selected ? "true" : "false");
          if (option.disabled || (parent && parent.disabled)) item.setAttribute("aria-disabled", "true");
          else item.tabIndex = -1;
          item.dataset.index = index;
          list.appendChild(item);
        });
        if (!list.children.length) list.appendChild(el("li", "combobox-empty", "Không tìm thấy"));
      }

      var typed = "";
      var typedAt = 0;
      node.addEventListener("keydown", function (e) {
        var all = items();
        var at = all.indexOf(document.activeElement);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          var next = e.key === "ArrowDown" ? all[at + 1] : all[at - 1];
          if (next) next.focus();
          else if (e.key === "ArrowUp" && search) search.focus();
        } else if ((e.key === "Home" || e.key === "End") && at >= 0) {
          e.preventDefault();
          if (all.length) all[e.key === "Home" ? 0 : all.length - 1].focus();
        } else if (e.key === "Enter" || (e.key === " " && at >= 0)) {
          e.preventDefault();
          var item = at >= 0 ? all[at] : all[0];
          if (item) choose(+item.dataset.index);
        } else if (!search && e.key.length === 1) {
          typed = (Date.now() - typedAt < 700 ? typed : "") + fold(e.key);
          typedAt = Date.now();
          var match = all.filter(function (i) {
            return fold(i.textContent).indexOf(typed) === 0;
          })[0];
          if (match) match.focus();
        }
      });
      list.addEventListener("click", function (e) {
        var item = e.target.closest(".combobox-item:not([aria-disabled])");
        if (item) choose(+item.dataset.index);
      });

      render("");
      showPopup(trigger, node, {
        matchWidth: true,
        onClose: function () {
          trigger.setAttribute("aria-expanded", "false");
        },
      });
      trigger.setAttribute("aria-expanded", "true");
      if (search) {
        search.addEventListener("input", function () {
          render(search.value);
          place();
        });
      }
      var active = list.querySelector(".combobox-item-active");
      if (active) list.scrollTop = active.offsetTop - list.clientHeight / 2;
      var target = search || active || items()[0];
      if (target) target.focus({ preventScroll: true });
    }

    function toggle() {
      if (openPopup && openPopup.anchor === trigger) closePopup(true);
      else open();
    }

    trigger.addEventListener("click", toggle);
    trigger.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!openPopup || openPopup.anchor !== trigger) open();
      }
    });
    // Form validation focuses the native select so its bubble lines up with the trigger.
    native.addEventListener("keydown", function (e) {
      if (e.key === "Tab") return;
      e.preventDefault();
      trigger.focus();
      if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") open();
    });

    hookProperties(native, ["value", "selectedIndex"], sync);
    watch(native, { attributes: true, childList: true, subtree: true, attributeFilter: ["disabled", "selected", "label"] }, sync);
    native.__hcSync = sync;
    sync();
  }

  /* ── Number stepper ─────────────────────────────────────── */

  function enhanceNumber(native) {
    var built = wrap(native, "number");
    built.wrapper.removeAttribute("style");
    Array.from(native.classList).forEach(function (c) {
      if (LAYOUT_CLASS.test(c)) native.classList.remove(c);
    });
    native.classList.add("hc-input");
    var steps = el("span", "hc-steps");
    var up = button("hc-step", null, "Tăng");
    var down = button("hc-step", null, "Giảm");
    up.appendChild(icon("up"));
    down.appendChild(icon("down"));
    [up, down].forEach(function (b) {
      b.tabIndex = -1;
      b.addEventListener("mousedown", function (e) {
        e.preventDefault();
      });
      b.addEventListener("click", function (e) {
        e.preventDefault();
        if (native.disabled || native.readOnly) return;
        var before = native.value;
        if (native.step === "any") {
          var next = (Number(native.value) || 0) + (b === up ? 1 : -1);
          if (native.min !== "") next = Math.max(next, Number(native.min));
          if (native.max !== "") next = Math.min(next, Number(native.max));
          native.value = String(Math.round(next * 1e10) / 1e10);
        } else {
          try {
            if (b === up) native.stepUp();
            else native.stepDown();
          } catch (err) {
            return;
          }
        }
        if (native.value !== before) emit(native, ["input", "change"]);
      });
      steps.appendChild(b);
    });
    built.wrapper.appendChild(native);
    built.wrapper.appendChild(steps);

    function sync() {
      steps.hidden = native.disabled || native.readOnly;
    }
    watch(native, { attributes: true, attributeFilter: ["disabled", "readonly"] }, sync);
    sync();
  }

  /* ── File picker ────────────────────────────────────────── */

  function enhanceFile(native) {
    var built = wrap(native, "file");
    var box = el("span", built.classes.join(" ") + " hc-file-box");
    var pickButton = button("hc-file-btn", native.multiple ? "Chọn các tệp" : "Chọn tệp");
    var name = el("span", "hc-file-name");
    name.setAttribute("aria-live", "polite");
    box.appendChild(pickButton);
    box.appendChild(name);
    built.wrapper.appendChild(box);
    built.wrapper.appendChild(native);
    hideNative(native);

    function sync() {
      var files = Array.from(native.files || []);
      name.textContent = files.length ? files.map(function (f) { return f.name; }).join(", ") : "Chưa chọn tệp nào";
      name.classList.toggle("hc-file-empty", !files.length);
      pickButton.disabled = native.disabled;
    }

    box.addEventListener("click", function () {
      if (!native.disabled) native.click();
    });
    ["dragenter", "dragover"].forEach(function (type) {
      box.addEventListener(type, function (e) {
        e.preventDefault();
        box.classList.add("hc-file-over");
      });
    });
    box.addEventListener("dragleave", function () {
      box.classList.remove("hc-file-over");
    });
    box.addEventListener("drop", function (e) {
      e.preventDefault();
      box.classList.remove("hc-file-over");
      if (native.disabled || !e.dataTransfer.files.length) return;
      native.files = e.dataTransfer.files;
      emit(native, ["input", "change"]);
    });
    native.addEventListener("change", sync);
    native.addEventListener("keydown", function (e) {
      if (e.key !== "Tab") {
        e.preventDefault();
        pickButton.focus();
      }
    });
    hookProperties(native, ["value", "files"], sync);
    watch(native, { attributes: true, attributeFilter: ["disabled"] }, sync);
    native.__hcSync = sync;
    sync();
  }

  /* ── Wiring ─────────────────────────────────────────────── */

  function enhance(native) {
    if (native.__hc || native.hasAttribute("data-native")) return;
    var type = native.tagName === "SELECT" ? "select" : native.getAttribute("type");
    // Hidden file inputs are opened by their own styled button or dropzone.
    if (type === "file" && (native.classList.contains("hidden") || native.closest(".htql-import-dropzone"))) return;
    if (type === "select" && (native.multiple || native.size > 1)) return;
    native.__hc = true;
    if (DATE_KINDS[type]) enhanceDateLike(native);
    else if (type === "select") enhanceSelect(native);
    else if (type === "number") enhanceNumber(native);
    else if (type === "file") enhanceFile(native);
  }

  function enhanceAll(root) {
    if (root.matches && root.matches(SELECTOR)) enhance(root);
    if (root.querySelectorAll) root.querySelectorAll(SELECTOR).forEach(enhance);
  }

  document.addEventListener(
    "reset",
    function (e) {
      var form = e.target;
      setTimeout(function () {
        form.querySelectorAll(".hc-native").forEach(function (native) {
          if (native.__hcSync) native.__hcSync();
        });
      }, 0);
    },
    true,
  );

  /* ── alert / confirm / prompt ───────────────────────────── */

  function dialog(kind, message, options) {
    return new Promise(function (resolve) {
      var id = "hc-dialog-" + ++seq;
      var back = document.activeElement;
      var node = el("dialog", "hc-dialog" + (options.danger ? " hc-dialog-danger" : ""));
      node.setAttribute("role", kind === "prompt" ? "dialog" : "alertdialog");
      node.setAttribute("aria-labelledby", id);
      var form = el("form");
      var body = el("div", "hc-dialog-body");
      var badge = el("span", "hc-dialog-icon");
      badge.appendChild(icon(options.danger ? "warning" : kind === "alert" ? "info" : "question"));
      var text = el("p", "hc-dialog-msg", message);
      text.id = id;
      body.appendChild(badge);
      body.appendChild(text);
      form.appendChild(body);

      var field = null;
      if (kind === "prompt") {
        field = el("input", "form-control w-full");
        field.type = options.type || "text";
        if (field.type === "number") {
          field.step = "any";
          field.min = "0";
        }
        field.value = options.value || "";
        field.setAttribute("aria-labelledby", id);
        var holder = el("div", "hc-dialog-field");
        holder.appendChild(field);
        form.appendChild(holder);
      }

      var actions = el("div", "hc-dialog-actions");
      var cancel = button("htql-modal-btn-outline", "Hủy");
      var ok = el("button", "hc-dialog-ok", options.okLabel || (kind === "alert" ? "Đóng" : "Đồng ý"));
      ok.type = "submit";
      if (kind !== "alert") actions.appendChild(cancel);
      actions.appendChild(ok);
      form.appendChild(actions);
      node.appendChild(form);
      document.body.appendChild(node);
      if (field) enhance(field);

      var done = false;
      function finish(accepted) {
        if (done) return;
        done = true;
        var value = field ? field.value : null;
        closePopup();
        node.close();
        node.remove();
        if (back && back.isConnected && back.focus) back.focus({ preventScroll: true });
        if (kind === "confirm") resolve(accepted);
        else if (kind === "prompt") resolve(accepted ? value : null);
        else resolve();
      }

      form.addEventListener("submit", function (e) {
        e.preventDefault();
        finish(true);
      });
      cancel.addEventListener("click", function () {
        finish(false);
      });
      node.addEventListener("keydown", function (e) {
        if (e.key !== "Escape") return;
        // Keep the page modal underneath open.
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      });
      node.addEventListener("cancel", function (e) {
        e.preventDefault();
        finish(false);
      });
      node.showModal();
      if (field) {
        var visible = node.querySelector(".hc-dialog-field .hc-input") || field;
        visible.focus();
        if (field.type === "text") field.select();
      } else {
        ok.focus();
      }
    });
  }

  window.htqlAlert = function (message) {
    return dialog("alert", message, {});
  };
  window.htqlConfirm = function (message, options) {
    return dialog("confirm", message, options || {});
  };
  window.htqlPrompt = function (message, value, options) {
    var o = Object.assign({ value: value }, options);
    return dialog("prompt", message, o);
  };
  window.htqlEnhanceControls = enhanceAll;

  enhanceAll(document.body);
  new MutationObserver(function (records) {
    records.forEach(function (record) {
      record.addedNodes.forEach(function (node) {
        if (node.nodeType === 1) enhanceAll(node);
      });
    });
    if (openPopup && !openPopup.anchor.isConnected) closePopup();
  }).observe(document.body, { childList: true, subtree: true });
})();
