/**
 * "+ Tạo mới" popup for comboboxes inside [data-create-kind]: a button next to the
 * field and, when the typed name does not exist, an entry at the top of the dropdown.
 */
(function () {
  var TITLES = { kh: "Khách hàng mới", hang: "Hãng mới", cty: "Công ty vận tải mới", chuyen: "Chuyến xe mới" };
  var options = null;

  function escHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function norm(s) {
    return String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/gi, "d")
      .replace(/ł/gi, "l")
      .toLowerCase()
      .trim();
  }

  function field(label, name, attrs) {
    return '<label class="block text-sm font-medium">' + label + '<input name="' + name + '" class="form-control w-full" ' + (attrs || "") + "></label>";
  }
  function select(label, name, list) {
    return (
      '<label class="block text-sm font-medium">' + label + '<select name="' + name + '" class="form-control w-full" required><option value="">— Chọn —</option>' +
      list.map(function (o) { return '<option value="' + escHtml(o.id) + '">' + escHtml(o.label) + "</option>"; }).join("") +
      "</select></label>"
    );
  }

  async function fieldsFor(kind, name) {
    var value = 'value="' + escHtml(name) + '"';
    if (kind === "kh") return field("Tên khách *", "ten", "required " + value) + field("Số điện thoại", "sdt");
    if (kind === "hang") return field("Tên hãng *", "ten", "required " + value) + field("Nước", "nuoc");
    if (kind === "cty") return field("Tên công ty *", "ten", "required " + value) + field("Số điện thoại", "sdt");
    if (!options) options = await (await fetch("/lo-hang/api/quick-create/options")).json();
    return (
      select("Tuyến *", "tuyen_id", options.tuyen) +
      select("Xe *", "xe_id", options.xe) +
      field("Ngày đi *", "ngay_di", 'type="date" required value="' + options.today + '"') +
      (options.showCost ? field("Giá chuyến (PLN)", "gia_chuyen", 'type="number" step="0.01" min="0"') : "")
    );
  }

  async function open(kind, targetId, name) {
    var dialog = document.createElement("dialog");
    dialog.className = "htql-quick-dialog rounded-lg p-4 w-[22rem] max-w-[95vw] shadow-xl bg-white dark:bg-darkgray text-dark dark:text-white";
    dialog.style.margin = "auto";
    dialog.innerHTML =
      '<form class="space-y-2"><h3 class="text-base font-semibold">' + TITLES[kind] + "</h3>" +
      (await fieldsFor(kind, name)) +
      '<p class="text-error text-sm" data-error hidden></p>' +
      '<div class="flex justify-end gap-2 pt-1"><button type="button" class="htql-pill" data-cancel>Huỷ</button>' +
      '<button type="submit" class="btn text-sm">Tạo</button></div></form>';
    document.body.appendChild(dialog);
    dialog.addEventListener("close", function () { dialog.remove(); });
    dialog.querySelector("[data-cancel]").addEventListener("click", function () { dialog.close(); });
    dialog.querySelector("form").addEventListener("submit", async function (e) {
      e.preventDefault();
      var body = Object.fromEntries(new FormData(e.target).entries());
      var res = await fetch("/lo-hang/api/quick-create/" + kind, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) {
        var error = dialog.querySelector("[data-error]");
        error.textContent = data.error || "Lỗi";
        error.hidden = false;
        return;
      }
      window.htqlComboboxAdd(targetId, data);
      dialog.close();
    });
    dialog.showModal();
  }

  /** Runs after the combobox has rendered its list for the typed text. */
  function addCreateItem(input) {
    var wrap = input.closest("[data-htql-combobox]");
    var holder = input.closest("[data-create-kind]");
    if (!wrap || !holder) return;
    var list = wrap.querySelector(".combobox-menu");
    var typed = input.value.trim();
    if (!list || !typed) return;
    var wanted = norm(typed);
    var exists = (wrap._htqlNormalized || []).some(function (o) {
      return o.n === wanted || o.n.endsWith("- " + wanted);
    });
    if (exists) return;
    var item = document.createElement("li");
    item.className = "htql-create-option";
    item.setAttribute("role", "option");
    item.tabIndex = -1;
    item.textContent = "+ Tạo mới: " + typed;
    item.addEventListener("mousedown", function (e) {
      e.preventDefault();
      input.blur();
      list.classList.add("hidden");
      open(holder.getAttribute("data-create-kind"), wrap.getAttribute("data-id"), typed);
    });
    list.append(item);
  }

  document.addEventListener("input", function (e) {
    if (e.target.matches('[data-create-kind] input[type="text"]')) addCreateItem(e.target);
  });

  document.addEventListener("click", function (e) {
    var button = e.target.closest("[data-quick-create]");
    if (!button) return;
    e.preventDefault();
    open(button.getAttribute("data-quick-create"), button.getAttribute("data-target"), "");
  });
})();
