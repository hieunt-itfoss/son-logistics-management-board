/** Editable preview table of the "Nhập từ ảnh / Excel" page. */
window.htqlNhap = function (data) {
  var isCash = data.kind === "so";
  var rows = (isCash ? data.cash : data.lots).map(function (r) { r.include = !r.dup; return r; });
  var head = document.getElementById("nhHead");
  var body = document.getElementById("nhBody");
  var done = false;

  function h(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function fmt(n) { return (Math.round((n || 0) * 100) / 100).toLocaleString("vi-VN"); }
  function prices(khId) {
    var kh = data.kh.find(function (k) { return k.id === khId; });
    return String((kh && kh.gia) || "").split(/[,;\/\s]+/).map(Number).filter(function (n) { return n > 0; });
  }

  function field(key, type, value, extra) {
    return '<input data-k="' + key + '" type="' + type + '" class="htql-inline-input" value="' + h(value) + '"' + (extra || "") + ">";
  }
  function options(list, value, empty) {
    var out = empty === null ? "" : '<option value="">' + h(empty) + "</option>";
    return out + list.map(function (o) {
      var v = o.id !== undefined ? o.id : o;
      return '<option value="' + h(v) + '"' + (v === value ? " selected" : "") + ">" + h(o.ten !== undefined ? o.ten : o) + "</option>";
    }).join("");
  }
  function select(key, inner, warn) {
    return '<select data-k="' + key + '" class="htql-inline-input' + (warn ? " htql-field-warn" : "") + '">' + inner + "</select>";
  }
  function unknownName(raw, kind, key) {
    return '<div class="htql-sub">"' + h(raw) + '" <button type="button" class="htql-link" data-new="' + kind + '" data-for="' + key + '">+ Tạo mới</button></div>';
  }
  function status(r) {
    var out = [];
    if (r.dup) out.push('<div class="text-error text-xs font-semibold">Trùng phiếu đã có</div><label class="text-xs"><input type="checkbox" data-k="force"' + (r.force ? " checked" : "") + "> Vẫn nhập</label>");
    if (r.warn) out.push('<div class="text-warning text-xs">' + h(r.warn) + "</div>");
    if (r.result) out.push('<div class="text-xs font-semibold">' + h(r.result) + "</div>");
    return out.join("");
  }

  function cashRow(r) {
    var party = r.khId ? "kh:" + r.khId : r.nvId ? "nv:" + r.nvId : "";
    var group = function (label, prefix, list) {
      return '<optgroup label="' + label + '">' + options(list.map(function (o) { return { id: prefix + o.id, ten: o.ten }; }), party, null) + "</optgroup>";
    };
    var unknown = r.ten && !party;
    return [
      select("loai", options([{ id: "thu", ten: "Thu" }, { id: "chi", ten: "Chi" }], r.loai, null)),
      field("ngay", "date", r.ngay),
      select("party", '<option value="">' + (r.loai === "thu" ? "— Không gắn khách —" : "— Người khác —") + "</option>" + group("Khách", "kh:", data.kh) + (r.loai === "chi" ? group("Nhân viên", "nv:", data.nv) : ""), unknown) +
        (unknown ? unknownName(r.ten, "kh", "khId") : ""),
      field("noiDung", "text", r.noiDung),
      field("soTien", "number", r.soTien || "", ' step="0.01" min="0"'),
      select("tte", options(["PLN", "EUR", "USD"], r.tte, null)),
      select("dauMuc", options(r.loai === "thu" ? data.dauMucThu : data.dauMucChi, r.dauMuc, "— Chọn —"), !r.dauMuc),
      r.loai === "thu" ? '<input type="checkbox" data-k="ung"' + (r.ung ? " checked" : "") + ' title="Khách ứng trước">' : "",
    ];
  }

  function lotRow(r) {
    var pills = prices(r.khId).map(function (p) { return '<button type="button" class="htql-pill" data-gia="' + p + '">' + p + "</button>"; }).join("");
    var cells = [
      select("hangId", options(data.hang, r.hangId, "— Chọn —"), !r.hangId) + (!r.hangId && r.rawGui ? unknownName(r.rawGui, "hang", "hangId") : ""),
      select("khId", options(data.kh, r.khId, "— Chọn —"), !r.khId) + (!r.khId && r.rawNhan ? unknownName(r.rawNhan, "kh", "khId") : ""),
      field("soKien", "number", r.soKien || "", ' min="0"'),
      field("donGia", "number", r.donGia || "", ' step="0.01" min="0"') + '<div class="flex flex-wrap gap-1 mt-1">' + pills + "</div>",
      field("tienVT", "number", r.tienVT || "", ' step="0.01" min="0"'),
      select("tte", options(["PLN", "EUR", "USD"], r.tte, null)),
    ];
    if (data.canTienHang) {
      cells.push(field("tienHang", "number", r.tienHang || "", ' step="0.01" min="0"'), select("tteTH", options(["EUR", "PLN", "USD"], r.tteTH, null)));
    }
    cells.push(field("ghiChu", "text", r.ghiChu));
    return cells;
  }

  var titles = isCash
    ? ["Loại", "Ngày", "Đối tượng", "Nội dung", "Số tiền", "Tiền", "Đầu mục", "Ứng"]
    : ["Người gửi", "Người nhận", "Kiện", "Đơn giá", "Tiền VT", "Tiền"].concat(data.canTienHang ? ["Tiền hàng", "Tiền"] : [], ["Ghi chú"]);
  head.innerHTML = "<tr><th>Nhập</th>" + titles.map(function (t) { return "<th>" + t + "</th>"; }).join("") + "<th></th></tr>";

  function rowHtml(i) {
    var r = rows[i];
    var cells = (isCash ? cashRow(r) : lotRow(r)).map(function (c) { return "<td>" + c + "</td>"; }).join("");
    return '<tr data-i="' + i + '" class="' + (r.include ? "" : "opacity-60") + '"><td><input type="checkbox" data-k="include"' + (r.include ? " checked" : "") + "></td>" + cells + "<td>" + status(r) + "</td></tr>";
  }
  function renderRow(i) {
    var tr = body.querySelector('tr[data-i="' + i + '"]');
    if (tr) tr.outerHTML = rowHtml(i);
  }
  function renderAll() {
    body.innerHTML = rows.map(function (_, i) { return rowHtml(i); }).join("");
    totals();
  }

  function isEmpty(r) {
    return isCash ? !Number(r.soTien) && !r.ten && !r.noiDung : !r.khId && !r.hangId && !Number(r.soKien) && !r.rawNhan && !r.rawGui;
  }
  function totals() {
    var picked = rows.filter(function (r) { return r.include && !isEmpty(r); });
    var sums = {};
    var add = function (key, tte, v) { (sums[key] = sums[key] || {})[tte] = ((sums[key] || {})[tte] || 0) + v; };
    var kien = 0;
    picked.forEach(function (r) {
      if (isCash) add(r.loai === "thu" ? "Thu" : "Chi", r.tte, Number(r.soTien) || 0);
      else {
        kien += Number(r.soKien) || 0;
        add("Vận tải", r.tte, Number(r.tienVT) || 0);
        if (Number(r.tienHang)) add("Tiền hàng", r.tteTH, Number(r.tienHang));
      }
    });
    var parts = Object.keys(sums).map(function (k) {
      return k + ": " + Object.keys(sums[k]).map(function (t) { return fmt(sums[k][t]) + " " + t; }).join(", ");
    });
    document.getElementById("nhSum").textContent = picked.length + " dòng" + (isCash ? "" : " · " + kien + " kiện") + (parts.length ? " · " + parts.join(" · ") : "");
    if (isCash) reconcile();
  }

  var chot = document.getElementById("nhChot");
  if (chot) {
    var ccys = Array.from(new Set(Object.keys(data.base).concat(Object.keys(data.soChot), rows.map(function (r) { return r.tte; }))));
    if (!ccys.length) ccys = ["PLN"];
    chot.innerHTML = '<div class="font-semibold mb-1">Đối chiếu số chốt sổ cuối ngày ' + h(data.closingDate.split("-").reverse().join("/")) + "</div>" +
      ccys.map(function (t) {
        return '<div class="flex flex-wrap items-center gap-2 mb-1"><span class="w-10 font-mono">' + h(t) + '</span><span>Theo phần mềm sau khi nhập: <b data-calc="' + h(t) + '"></b></span>' +
          '<label class="flex items-center gap-1">Số chốt trong sổ <input type="number" step="0.01" data-chot="' + h(t) + '" class="htql-inline-input w-32" value="' + h(data.soChot[t] === undefined ? "" : data.soChot[t]) + '"></label>' +
          '<span data-diff="' + h(t) + '" class="font-semibold"></span></div>';
      }).join("");
    chot.addEventListener("input", reconcile);
  }

  function reconcile() {
    if (!chot) return;
    chot.querySelectorAll("[data-calc]").forEach(function (el) {
      var t = el.getAttribute("data-calc");
      var total = rows.reduce(function (sum, r) {
        if (!r.include || r.tte !== t || r.ngay > data.closingDate) return sum;
        return sum + (r.loai === "thu" ? 1 : -1) * (Number(r.soTien) || 0);
      }, data.base[t] || 0);
      el.textContent = fmt(total) + " " + t;
      var written = chot.querySelector('[data-chot="' + t + '"]').value;
      var diff = chot.querySelector('[data-diff="' + t + '"]');
      var gap = Math.round((Number(written) - total) * 100) / 100;
      diff.textContent = written === "" ? "" : gap === 0 ? "✓ Khớp" : "Lệch " + (gap > 0 ? "+" : "") + fmt(gap) + " " + t;
      diff.className = "font-semibold " + (gap === 0 ? "text-success" : "text-error");
    });
  }

  function reprice(r) {
    var list = prices(r.khId);
    if (!Number(r.donGia) && list.length && !Number(r.tienVT)) r.donGia = list[0];
    if (Number(r.donGia)) r.tienVT = Math.round(r.donGia * (Number(r.soKien) || 0) * 100) / 100;
    r.warn = Number(r.donGia) && list.length && list.indexOf(Number(r.donGia)) < 0 ? "Đơn giá khác bảng giá (" + list.join(" / ") + ")" : "";
  }

  body.addEventListener("input", function (e) {
    var key = e.target.getAttribute("data-k");
    var tr = e.target.closest("tr[data-i]");
    if (!key || !tr || e.target.tagName === "SELECT" || e.target.type === "checkbox") return;
    var r = rows[Number(tr.getAttribute("data-i"))];
    r[key] = e.target.value;
    if (key === "soKien" || key === "donGia") {
      reprice(r);
      tr.querySelector('[data-k="tienVT"]').value = r.tienVT || "";
    }
    totals();
  });

  body.addEventListener("change", function (e) {
    var key = e.target.getAttribute("data-k");
    var tr = e.target.closest("tr[data-i]");
    if (!key || !tr) return;
    var i = Number(tr.getAttribute("data-i"));
    var r = rows[i];
    if (key === "include") {
      r.include = e.target.checked;
      if (r.dup) r.force = r.include;
    } else if (key === "force") {
      r.force = r.include = e.target.checked;
    } else if (key === "ung") {
      r.ung = e.target.checked;
    } else if (key === "party") {
      var parts = e.target.value.split(":");
      r.khId = parts[0] === "kh" ? parts[1] : "";
      r.nvId = parts[0] === "nv" ? parts[1] : "";
    } else if (e.target.tagName === "SELECT") {
      r[key] = e.target.value;
      if (key === "loai") {
        r.nvId = "";
        if ((r.loai === "thu" ? data.dauMucThu : data.dauMucChi).indexOf(r.dauMuc) < 0) r.dauMuc = "";
      }
      if (key === "khId" && !isCash) reprice(r);
    } else return;
    renderRow(i);
    totals();
  });

  body.addEventListener("click", async function (e) {
    var tr = e.target.closest("tr[data-i]");
    if (!tr) return;
    var i = Number(tr.getAttribute("data-i"));
    var r = rows[i];
    if (e.target.hasAttribute("data-gia")) {
      r.donGia = Number(e.target.getAttribute("data-gia"));
      reprice(r);
      renderRow(i);
      totals();
      return;
    }
    var kind = e.target.getAttribute("data-new");
    if (!kind) return;
    var key = e.target.getAttribute("data-for");
    var raw = isCash ? r.ten : kind === "hang" ? r.rawGui : r.rawNhan;
    var name = await htqlPrompt(kind === "hang" ? "Tên hãng mới" : "Tên khách mới", raw);
    if (!name) return;
    var res = await fetch("/lo-hang/api/quick-create/" + kind, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ten: name }),
    });
    var made = await res.json().catch(function () { return {}; });
    if (!res.ok) return htqlAlert(made.error || "Không tạo được");
    (kind === "hang" ? data.hang : data.kh).push({ id: made.value, ten: name, gia: "" });
    // The same written name on other rows now has a match too.
    rows.forEach(function (other) {
      if (other[key]) return;
      var otherRaw = isCash ? other.ten : kind === "hang" ? other.rawGui : other.rawNhan;
      if (otherRaw === raw) other[key] = made.value;
    });
    renderAll();
  });

  document.getElementById("nhAdd").addEventListener("click", function () {
    rows.push(
      isCash
        ? { include: true, loai: "thu", ngay: data.ngay, ten: "", noiDung: "", soTien: 0, tte: "PLN", dauMuc: "", khId: "", nvId: "" }
        : { include: true, hangId: "", khId: "", rawGui: "", rawNhan: "", soKien: 0, donGia: 0, tienVT: 0, tte: "PLN", tienHang: 0, tteTH: "EUR", ghiChu: "" }
    );
    renderAll();
  });

  window.nhConfirm = async function (button) {
    var msg = document.getElementById("nhMsg");
    if (done) return;
    if (!rows.some(function (r) { return r.include && !isEmpty(r); })) {
      msg.textContent = "Chưa chọn dòng nào";
      return;
    }
    button.disabled = true;
    msg.textContent = "";
    var payload = { kind: data.kind, ngay: data.ngay, chuyenXeId: data.chuyenXeId, anhId: data.anhId };
    var sent = rows.map(function (r) { return Object.assign({}, r, { include: r.include && !isEmpty(r) }); });
    payload[isCash ? "cash" : "lots"] = sent;
    var res = await fetch("/nhap-ai/api/xac-nhan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    var out = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      button.disabled = false;
      msg.textContent = out.error || "Lỗi";
      return;
    }
    done = true;
    var picked = [];
    sent.forEach(function (r, i) { if (r.include) picked.push(i); });
    picked.forEach(function (i) { rows[i].result = out.skipped.indexOf(i) >= 0 ? "Trùng — bỏ qua" : "Đã nhập"; });
    renderAll();
    msg.className = "text-success font-semibold";
    msg.innerHTML = "Đã nhập " + out.created + " dòng" + (out.skipped.length ? ", bỏ qua " + out.skipped.length + " dòng trùng" : "") +
      ' · <a class="htql-link" href="' + (isCash ? "/thu-chi" : "/lo-hang") + '">Xem phiếu</a>';
  };

  if (!rows.length) for (var n = 0; n < 3; n++) document.getElementById("nhAdd").click();
  renderAll();
};
