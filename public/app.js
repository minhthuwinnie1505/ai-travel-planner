// AI Travel Planner: the screens. No framework, no external script.
// Data is written into the page with textContent only (never as markup),
// and the only server calls are the endpoints in docs/contract/.

const state = {
  token: null,
  userId: null,
  tab: "search",
  groupId: null,
  proposal: null,
  draft: null,
  aiJob: null,
};

const THEME_KEY = "atp.theme";
let aiJobSeq = 0;

function currentTheme() {
  const attr = document.documentElement.dataset.theme;
  if (attr === "dark" || attr === "light") return attr;
  return globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function initTheme() {
  try {
    const saved = globalThis.localStorage?.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") {
      document.documentElement.dataset.theme = saved;
    }
  } catch {
    // storage can be blocked
  }
}

function toggleTheme() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    globalThis.localStorage?.setItem(THEME_KEY, next);
  } catch {
    // storage can be blocked
  }
  renderHeader();
}

initTheme();

globalThis.addEventListener?.("beforeunload", (e) => {
  if (state.draft?.dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
});

const details = new Map();

// Signing in survives a reload of this tab; each window keeps its own account.
const SESSION_KEY = "atp-session";
function keepSession() {
  try {
    const { token, userId, groupId, tab } = state;
    if (token)
      globalThis.sessionStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ token, userId, groupId, tab }),
      );
    else globalThis.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // storage can be blocked: the app then simply asks to sign in again
  }
}
try {
  Object.assign(state, JSON.parse(globalThis.sessionStorage.getItem(SESSION_KEY) ?? "{}"));
} catch {
  // nothing usable stored
}

const $ = (sel) => document.querySelector(sel);
const fmt = (n) => `${Number(n).toLocaleString("vi-VN")} ₫`;

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

const DAY_LABELS = {
  mon: "Thứ Hai",
  tue: "Thứ Ba",
  wed: "Thứ Tư",
  thu: "Thứ Năm",
  fri: "Thứ Sáu",
  sat: "Thứ Bảy",
  sun: "Chủ Nhật",
};

const TYPE_LABELS = {
  museum: "Bảo tàng",
  landmark: "Địa danh",
  religious_site: "Địa điểm tôn giáo",
  park_nature: "Công viên / Thiên nhiên",
  entertainment: "Giải trí",
  art_culture: "Nghệ thuật / Văn hóa",
  shopping_mall: "Trung tâm thương mại",
  market: "Chợ",
  street_food: "Ẩm thực đường phố",
  restaurant: "Nhà hàng",
  cafe: "Quán cà phê",
  nightlife: "Giải trí về đêm",
};

const typeLabel = (type) => TYPE_LABELS[type] ?? type;

// Most places in the shared dataset have no licensed photo (data/shared/README.md): the product
// owners' own guidance for that case is "show a representative image by category", so this is that
// representative image — an emoji, not a network fetch, which the page's CSP (img-src 'self' data:)
// would block anyway.
const TYPE_PLACEHOLDER = {
  museum: "🏛️",
  landmark: "🗿",
  religious_site: "🛕",
  park_nature: "🌳",
  entertainment: "🎡",
  art_culture: "🎨",
  shopping_mall: "🛍️",
  market: "🧺",
  street_food: "🍜",
  restaurant: "🍽️",
  cafe: "☕",
  nightlife: "🌃",
};
const typePlaceholder = (type) => TYPE_PLACEHOLDER[type] ?? "📍";

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);

  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;

    if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }

  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(typeof kid === "object" ? kid : document.createTextNode(String(kid)));
  }

  return el;
}

const field = (label, input) => h("label", {}, label, input);

let toastTimer = null;

function say(message, ok = false, action = null) {
  const el = $("#status");
  if (toastTimer !== null) {
    globalThis.clearTimeout(toastTimer);
    toastTimer = null;
  }
  el.setAttribute("role", ok ? "status" : "alert");
  el.className = ok ? "ok" : "";
  if (!message) {
    el.replaceChildren();
    return;
  }
  const kids = [h("span", {}, message)];
  if (action?.label && typeof action.onClick === "function") {
    kids.push(
      h(
        "button",
        {
          type: "button",
          class: "toast-action",
          onclick: () => {
            action.onClick();
          },
        },
        action.label,
      ),
    );
  }
  kids.push(
    h(
      "button",
      {
        type: "button",
        class: "toast-close",
        "aria-label": "Đóng thông báo",
        onclick: () => say(""),
      },
      "×",
    ),
  );
  el.replaceChildren(...kids);
  if (ok) {
    toastTimer = globalThis.setTimeout(() => say(""), action ? 6000 : 5000);
  }
}

async function api(method, path, body, extraHeaders = {}, options = {}) {
  const headers = { ...extraHeaders };

  if (body !== undefined) headers["content-type"] = "application/json";
  if (state.token) headers.authorization = `Bearer ${state.token}`;

  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: options.signal,
  });

  const data = await res.json().catch(() => ({}));

  if (res.status === 401 && state.token) {
    state.token = null;
    state.userId = null;
    keepSession();
  }

  if (!res.ok) {
    const err = new Error(data.detail || data.title || `Lỗi ${res.status}`);
    err.status = res.status;
    err.problem = data;
    throw err;
  }

  return data;
}

// Xử lý lỗi và hiển thị thông báo trên giao diện.
const act = (fn) => async (event) => {
  event?.preventDefault?.();

  try {
    await fn(event);
  } catch (e) {
    say(e.message);
  }
};

async function placeDetail(id) {
  if (!details.has(id)) {
    details.set(id, await api("GET", `/places/${encodeURIComponent(id)}`));
  }

  return details.get(id);
}

let allPlacesCache = null;

async function loadAllPlaces() {
  if (!allPlacesCache) {
    const { places } = await api("GET", "/places");
    allPlacesCache = places;
  }

  return allPlacesCache;
}

function normalizeText(s) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .trim();
}

function filterPlaces(places, query, limit = 10) {
  const q = normalizeText(query);
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const scored = [];

  for (const p of places) {
    const idNorm = normalizeText(p.id);
    const nameNorm = normalizeText(p.name);
    const hay = normalizeText(`${p.id} ${p.name} ${p.type} ${typeLabel(p.type)} ${p.district}`);

    if (!tokens.every((t) => hay.includes(t))) continue;

    let rank = 3;
    if (q && idNorm === q) rank = 0;
    else if (q && nameNorm.startsWith(q)) rank = 1;
    else if (q && nameNorm.includes(q)) rank = 2;

    scored.push({ place: p, rank, name: nameNorm });
  }

  scored.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  return scored.slice(0, limit).map((x) => x.place);
}

function nextStopSlot(stops) {
  const pad = (n) => String(n).padStart(2, "0");
  const fmtMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  if (!stops.length) return { start: "09:00", end: "10:00" };

  const last = stops[stops.length - 1];
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(last?.end ?? ""));
  if (!m) return { start: "09:00", end: "10:00" };

  const startMin = Math.min(Number(m[1]) * 60 + Number(m[2]) + 30, 21 * 60);
  const endMin = Math.min(startMin + 60, 22 * 60);
  return { start: fmtMin(startMin), end: fmtMin(endMin) };
}

let pickerSeq = 0;

function placePicker({ id, placeholder, ariaLabel, onPick } = {}) {
  const listId = `place-list-${++pickerSeq}`;
  const input = h("input", {
    id,
    type: "text",
    autocomplete: "off",
    placeholder,
    role: "combobox",
    "aria-label": ariaLabel,
    "aria-autocomplete": "list",
    "aria-expanded": "false",
    "aria-controls": listId,
  });
  const list = h("div", { id: listId, class: "place-suggestions", role: "listbox", hidden: true });
  const el = h("div", { class: "place-picker" }, input, list);

  let selectedId = "";
  let matches = [];
  let activeIdx = -1;

  const hide = () => {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    activeIdx = -1;
  };

  const renderList = () => {
    if (!matches.length) {
      list.replaceChildren(h("p", { class: "place-empty muted" }, "Không tìm thấy địa điểm."));
    } else {
      list.replaceChildren(
        ...matches.map((p, idx) =>
          h(
            "button",
            {
              type: "button",
              role: "option",
              class: idx === activeIdx ? "place-option active" : "place-option",
              "aria-selected": idx === activeIdx ? "true" : "false",
              onmousedown: (e) => {
                e.preventDefault();
                pick(p);
              },
            },
            h("strong", {}, p.name),
            h("span", { class: "muted" }, `Mã ${p.id} · ${typeLabel(p.type)} · ${p.district}`),
          ),
        ),
      );
    }

    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
  };

  const pick = (p) => {
    selectedId = p.id;
    hide();
    if (onPick) {
      input.value = "";
      selectedId = "";
      onPick(p);
    } else {
      input.value = `${p.id} — ${p.name}`;
    }
  };

  const refresh = act(async () => {
    const places = await loadAllPlaces();
    matches = filterPlaces(places, input.value);
    activeIdx = matches.length ? 0 : -1;
    renderList();
  });

  input.addEventListener("focus", refresh);
  input.addEventListener("input", () => {
    selectedId = "";
    refresh();
  });
  input.addEventListener("blur", hide);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      hide();
      return;
    }

    if (list.hidden || !matches.length) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % matches.length;
      renderList();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + matches.length) % matches.length;
      renderList();
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(matches[activeIdx >= 0 ? activeIdx : 0]);
    }
  });

  const resolveId = () => {
    if (selectedId) return selectedId;
    const raw = input.value.trim();
    if (!raw) return "";

    if (allPlacesCache) {
      const lead = raw.split(/\s+[—-]\s+|\s+/)[0];
      const exact = allPlacesCache.find((p) => p.id.toLowerCase() === lead.toLowerCase());
      if (exact) return exact.id;

      const best = filterPlaces(allPlacesCache, raw, 1);
      if (best.length) return best[0].id;
    }

    return raw;
  };

  const clear = () => {
    selectedId = "";
    input.value = "";
    hide();
  };

  return { el, input, resolveId, clear };
}

// ---------- Thanh điều hướng ----------

const TABS = [
  ["search", "Tìm kiếm"],
  ["interests", "Sở thích"],
  ["group", "Nhóm"],
  ["plan", "Lập kế hoạch"],
  ["visits", "Đã ghé thăm"],
  ["posts", "Bài đăng"],
  ["companions", "Bạn đồng hành"],
];

function go(tab) {
  state.tab = tab;
  say("");
  render();
}

function renderHeader() {
  const nav = $("#nav");

  nav.replaceChildren(
    ...TABS.map(([id, label]) =>
      h(
        "button",
        {
          type: "button",
          "aria-current": state.tab === id ? "page" : false,
          onclick: () => go(id),
        },
        label,
      ),
    ),
  );

  const who = $("#who");
  const themeBtn = h(
    "button",
    {
      type: "button",
      class: "theme-toggle",
      "aria-label": "Chuyển chế độ giao diện sáng/tối",
      onclick: toggleTheme,
    },
    currentTheme() === "dark" ? "Chế độ sáng" : "Chế độ tối",
  );

  if (state.userId) {
    who.replaceChildren(
      themeBtn,
      ` Đang đăng nhập: ${state.userId} `,
      h(
        "button",
        {
          type: "button",
          onclick: async () => {
            if (state.token) {
              await api("POST", "/auth/logout").catch(() => {});
            }
            state.token = null;
            state.userId = null;
            state.proposal = null;
            state.draft = null;
            state.groupId = null;
            go("search");
          },
        },
        "Đăng xuất",
      ),
    );
  } else {
    const user = h("input", {
      id: "login-user",
      autocomplete: "username",
      placeholder: "Tên đăng nhập",
      required: true,
    });

    const pass = h("input", {
      id: "login-pass",
      type: "password",
      autocomplete: "current-password",
      placeholder: "Mật khẩu",
      required: true,
    });

    who.replaceChildren(
      h(
        "form",
        {
          class: "row",
          onsubmit: act(async () => {
            const r = await api("POST", "/auth/login", {
              username: user.value,
              password: pass.value,
            });

            state.token = r.token;
            state.userId = r.userId;

            say("Đăng nhập thành công.", true);
            render();
          }),
        },
        field("Tên đăng nhập", user),
        field("Mật khẩu", pass),
        h("button", { class: "primary" }, "Đăng nhập"),
        themeBtn,
      ),
    );
  }
}

const needSignIn = (root) => {
  root.append(
    h("p", { class: "card" }, "Vui lòng đăng nhập ở góc trên bên phải để sử dụng mục này."),
  );
};

// ---------- Tìm kiếm địa điểm ----------

async function viewSearch(root) {
  const type = h(
    "select",
    { id: "f-type" },
    h("option", { value: "" }, "Tất cả loại địa điểm"),
    Object.entries(TYPE_LABELS).map(([value, label]) => h("option", { value }, label)),
  );

  const district = h("input", {
    id: "f-district",
    placeholder: "Ví dụ: Quận 1",
  });

  const day = h(
    "select",
    { id: "f-day" },
    h("option", { value: "" }, "Tất cả các ngày"),
    DAYS.map((d) => h("option", { value: d }, DAY_LABELS[d])),
  );

  const time = h("input", {
    id: "f-time",
    type: "time",
  });

  const level = h(
    "select",
    { id: "f-level" },
    h("option", { value: "" }, "Tất cả mức giá"),
    [1, 2, 3, 4].map((n) => h("option", { value: n }, `Mức ${n}`)),
  );

  const results = h("div", { id: "results" });
  const detail = h("div", { id: "detail" });

  const search = act(async () => {
    const q = new URLSearchParams();

    if (type.value.trim()) q.set("type", type.value.trim());
    if (district.value.trim()) q.set("district", district.value.trim());
    if (day.value) q.set("day", day.value);
    if (time.value) q.set("time", time.value);
    if (level.value) q.set("priceLevel", level.value);

    const { places } = await api("GET", `/places?${q}`);

    results.replaceChildren(
      ...(places.length === 0
        ? [h("p", { class: "muted" }, "Không tìm thấy địa điểm phù hợp.")]
        : []),

      ...places.map((p) =>
        h(
          "div",
          { class: "card row" },
          h("strong", {}, p.name),
          h(
            "span",
            { class: "muted" },
            `Mã ${p.id} · ${typeLabel(p.type)} · ${p.district} · Mức giá ${p.priceLevel} · Vé ${fmt(p.ticketPrice ?? 0)}${p.outdoor ? " · Ngoài trời" : ""}`,
          ),
          h(
            "button",
            {
              type: "button",
              onclick: act(async () => showDetail(p.id)),
            },
            "Chi tiết",
          ),
        ),
      ),
    );
  });

  async function showDetail(id) {
    const p = await placeDetail(id);

    const hours = DAYS.map((d) => [
      DAY_LABELS[d],
      (p.hours?.[d] ?? []).map((x) => `${x.open}–${x.close}`).join(", ") || "Đóng cửa",
    ]);

    detail.replaceChildren(
      h(
        "section",
        {
          class: "card",
          "aria-label": `Chi tiết về ${p.name}`,
        },
        h("h2", {}, p.name),

        h(
          "p",
          { class: "muted" },
          `${typeLabel(p.type)} · ${p.district} · Mức giá ${p.priceLevel}`,
        ),

        h("p", {}, p.description),

        h("h3", {}, "Hình ảnh"),
        photosBox(p),

        h("h3", {}, "Bản đồ"),
        mapFrame(p),
        h(
          "p",
          {},
          h(
            "a",
            { href: p.mapUrl, target: "_blank", rel: "noopener noreferrer" },
            "Xem trên OpenStreetMap",
          ),
          ` · ${p.lat}, ${p.lng}`,
        ),

        h("h3", {}, "Giờ mở cửa"),

        h(
          "table",
          {},
          hours.map(([d, t]) => h("tr", {}, h("th", {}, d), h("td", {}, t))),
        ),

        h("h3", {}, "Thực đơn"),

        p.menu?.length
          ? h(
              "table",
              {},
              p.menu.map((m) => h("tr", {}, h("td", {}, m.name), h("td", {}, fmt(m.price)))),
            )
          : h("p", { class: "muted" }, "Chưa có thông tin thực đơn."),

        h(
          "p",
          { class: "muted" },
          `Giá vé: ${p.ticketPrice === null ? "Chưa có thông tin" : fmt(p.ticketPrice)}`,
        ),

        state.userId
          ? h(
              "div",
              { class: "row" },
              h(
                "button",
                {
                  type: "button",
                  onclick: act(async () => {
                    await api("POST", `/places/${encodeURIComponent(p.id)}/want-to-go`);
                    say("Đã thêm vào danh sách muốn đến.", true);
                  }),
                },
                "Muốn đến",
              ),
              h(
                "button",
                {
                  type: "button",
                  onclick: act(async () => {
                    await api("POST", `/places/${encodeURIComponent(p.id)}/check-in`);
                    say("Đã check-in!", true);
                    await showDetail(p.id);
                  }),
                },
                "Check-in",
              ),
            )
          : null,

        h("h3", {}, "Đánh giá"),

        reviewsBox(p.id),
      ),
    );

    detail.scrollIntoView?.();
  }

  // Licensed photos come from Wikimedia Commons in the browser, always shown with their credit.
  // A place with no licensed photo gets the category placeholder instead.
  function mapFrame(p) {
    const d = 0.004;
    const bbox = [p.lng - d, p.lat - d, p.lng + d, p.lat + d].join(",");
    return h("iframe", {
      class: "map",
      title: `Bản đồ ${p.name}`,
      src: `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${p.lat},${p.lng}`,
    });
  }

  const photoSrc = (page) =>
    page?.startsWith("https://commons.wikimedia.org/wiki/File:")
      ? `${page.replace("/wiki/File:", "/wiki/Special:FilePath/")}?width=480`
      : null;

  function photosBox(p) {
    if (!p.images?.length) {
      return h(
        "p",
        { class: "muted" },
        h("span", { "aria-hidden": "true" }, typePlaceholder(p.type)),
        " Chưa có ảnh có giấy phép mở cho địa điểm này.",
      );
    }
    return h(
      "ul",
      { class: "plain-list" },
      p.images.map((img) => {
        const src = photoSrc(img.page);
        let photoEl = null;
        if (src) {
          photoEl = h("img", {
            class: "photo",
            src,
            alt: p.name,
            loading: "lazy",
            onerror: () => {
              photoEl.replaceWith(
                h(
                  "p",
                  { class: "photo-fallback muted" },
                  h("span", { "aria-hidden": "true" }, typePlaceholder(p.type)),
                  " Không tải được ảnh xem trước — mở ảnh gốc bên dưới.",
                ),
              );
            },
          });
        }
        return h(
          "li",
          {},
          photoEl,
          h("a", { href: img.page, target: "_blank", rel: "noopener noreferrer" }, "Xem ảnh gốc"),
          ` — Ảnh: ${img.author} (`,
          h(
            "a",
            { href: img.license_url, target: "_blank", rel: "noopener noreferrer" },
            img.license,
          ),
          ")",
        );
      }),
    );
  }

  function reviewsBox(placeId) {
    const box = h("div", {});

    api("GET", `/places/${encodeURIComponent(placeId)}/reviews`).then(({ reviews }) => {
      const text = h("textarea", {
        rows: 2,
        cols: 40,
        placeholder: "Cảm nhận của bạn…",
        "aria-label": "Nội dung đánh giá",
      });
      const rating = h(
        "select",
        { "aria-label": "Số sao đánh giá" },
        [5, 4, 3, 2, 1].map((n) => h("option", { value: n }, `${n} sao`)),
      );

      box.replaceChildren(
        reviews.length === 0
          ? h("p", { class: "muted" }, "Chưa có đánh giá nào.")
          : reviews.map((r) => h("p", {}, h("strong", {}, `${r.rating} sao`), " — ", r.text)),

        state.userId
          ? h(
              "form",
              {
                class: "row",
                onsubmit: act(async () => {
                  await api("POST", `/places/${encodeURIComponent(placeId)}/reviews`, {
                    rating: Number(rating.value),
                    text: text.value,
                  });
                  say("Đã gửi đánh giá.", true);
                  await showDetail(placeId);
                }),
              },
              rating,
              text,
              h("button", { class: "primary" }, "Gửi đánh giá"),
            )
          : null,
      );
    });

    return box;
  }

  root.append(
    h("h2", {}, "Tìm kiếm địa điểm"),

    h(
      "form",
      {
        class: "card",
        onsubmit: search,
      },
      field("Loại địa điểm", type),
      field("Quận", district),
      field("Ngày mở cửa", day),
      field("Giờ tham quan", time),
      field("Mức giá", level),
      h("button", { class: "primary" }, "Tìm kiếm"),
    ),

    results,
    detail,
  );
}

// ---------- Sở thích ----------

async function viewInterests(root) {
  if (!state.userId) return needSignIn(root);

  const me = await api("GET", "/me");

  const input = h("input", {
    id: "interests",
    value: me.interests.join(", "),
    size: 40,
    placeholder: "Ví dụ: cà phê, bảo tàng, thiên nhiên",
  });

  root.append(
    h("h2", {}, "Sở thích của tôi"),

    h(
      "p",
      { class: "muted" },
      "Trợ lý AI sẽ sử dụng các sở thích này để đề xuất địa điểm. Hệ thống không sử dụng tên hoặc email của bạn. Tối đa 10 sở thích, phân tách bằng dấu phẩy.",
    ),

    h(
      "form",
      {
        class: "card row",
        onsubmit: act(async () => {
          const list = input.value
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);

          const r = await api("PUT", "/me/interests", {
            interests: list,
          });

          input.value = r.interests.join(", ");
          say("Đã lưu sở thích.", true);
        }),
      },

      field("Sở thích", input),

      h("button", { class: "primary" }, "Lưu"),
    ),
  );
}

// ---------- Quản lý nhóm ----------

async function loadGroups() {
  const { groups } = await api("GET", "/groups");

  if (!groups.some((g) => g.id === state.groupId)) {
    state.groupId = groups[0]?.id ?? null;
  }

  return groups;
}

function groupPicker(groups, onChange) {
  return h(
    "select",
    {
      id: "group-select",
      "aria-label": "Chọn nhóm",
      onchange: (e) => {
        state.groupId = e.target.value;
        state.proposal = null;
        state.draft = null;
        onChange();
      },
    },

    groups.map((g) =>
      h(
        "option",
        {
          value: g.id,
          selected: g.id === state.groupId,
        },
        g.name,
      ),
    ),
  );
}

async function viewGroup(root) {
  if (!state.userId) return needSignIn(root);

  const groups = await loadGroups();

  const name = h("input", {
    id: "g-name",
    placeholder: "Nhập tên nhóm",
    required: true,
  });

  const total = h("input", {
    id: "g-total",
    type: "number",
    min: 0,
    step: 1000,
    placeholder: "Nhập ngân sách nhóm",
    required: true,
  });

  const token = h("input", {
    id: "g-token",
    placeholder: "Nhập mã mời",
    value: location.hash.startsWith("#join=") ? location.hash.slice(6) : "",
  });

  root.append(
    h("h2", {}, "Quản lý nhóm"),

    h(
      "form",
      {
        class: "card row",
        onsubmit: act(async () => {
          const g = await api("POST", "/groups", {
            name: name.value,
            total: Number(total.value),
          });

          state.groupId = g.id;

          say("Đã tạo nhóm. Hãy chia sẻ liên kết mời với các thành viên.", true);

          render();
        }),
      },

      field("Tên nhóm mới", name),
      field("Ngân sách nhóm (₫)", total),

      h("button", { class: "primary" }, "Tạo nhóm"),
    ),

    h(
      "form",
      {
        class: "card row",
        onsubmit: act(async () => {
          const g = await api("POST", "/groups/join", {
            token: token.value.trim(),
          });

          state.groupId = g.id;

          history.replaceState(null, "", location.pathname);

          say("Bạn đã tham gia nhóm.", true);
          render();
        }),
      },

      field("Mã mời", token),

      h("button", {}, "Tham gia nhóm"),
    ),
  );

  if (groups.length === 0) {
    return root.append(h("p", { class: "muted" }, "Bạn chưa tham gia nhóm nào."));
  }

  root.append(groupPicker(groups, render));

  const g = await api("GET", `/groups/${state.groupId}`);

  const myCap = h("input", {
    id: "my-cap",
    type: "number",
    min: 0,
    step: 1000,
    placeholder: "Không giới hạn",
    value: g.members.find((m) => m.userId === state.userId)?.cap ?? "",
  });

  const newTotal = h("input", {
    id: "new-total",
    type: "number",
    min: 0,
    step: 1000,
    value: g.total,
  });

  root.append(
    h(
      "section",
      { class: "card" },

      h("h3", {}, g.name),

      h("p", {}, `Tổng ngân sách nhóm: ${fmt(g.total)}`),

      h(
        "table",
        {},

        h("tr", {}, h("th", {}, "Thành viên"), h("th", {}, "Giới hạn chi tiêu")),

        g.members.map((m) =>
          h(
            "tr",
            {},

            h("td", {}, m.userId + (m.userId === g.ownerId ? " (trưởng nhóm)" : "")),

            h("td", {}, m.cap === null ? "Không giới hạn" : fmt(m.cap)),
          ),
        ),
      ),

      h(
        "form",
        {
          class: "row",
          onsubmit: act(async () => {
            const cap = myCap.value === "" ? null : Number(myCap.value);

            await api("PUT", `/groups/${g.id}/members/${encodeURIComponent(state.userId)}/cap`, {
              cap,
            });

            say(
              "Đã lưu giới hạn chi tiêu của bạn. Bạn chỉ có thể thay đổi giới hạn của chính mình.",
              true,
            );

            render();
          }),
        },

        field("Giới hạn chi tiêu của tôi (₫)", myCap),

        h("button", {}, "Lưu giới hạn"),
      ),

      g.ownerId === state.userId
        ? h(
            "div",
            {},

            h(
              "form",
              {
                class: "row",
                onsubmit: act(async () => {
                  await api("PUT", `/groups/${g.id}/total`, { total: Number(newTotal.value) });

                  say("Đã cập nhật ngân sách nhóm.", true);
                  render();
                }),
              },

              field("Ngân sách nhóm (₫)", newTotal),

              h("button", {}, "Cập nhật ngân sách"),
            ),

            (() => {
              const inviteUrl = `${location.origin}/#join=${g.inviteToken}`;
              const inviteInput = h("input", {
                readonly: true,
                size: 60,
                value: inviteUrl,
                "aria-label": "Liên kết mời thành viên",
              });
              return field(
                "Liên kết mời",
                h(
                  "div",
                  { class: "row" },
                  inviteInput,
                  h(
                    "button",
                    {
                      type: "button",
                      onclick: async () => {
                        try {
                          await globalThis.navigator?.clipboard?.writeText(inviteUrl);
                          say("Đã sao chép liên kết mời.", true);
                        } catch {
                          inviteInput.select();
                          say("Không tự sao chép được — hãy nhấn Ctrl+C.", false);
                        }
                      },
                    },
                    "Sao chép liên kết",
                  ),
                ),
              );
            })(),
          )
        : null,
    ),
  );
}

// ---------- Lập kế hoạch ----------

const warningBox = (w) =>
  w
    ? h(
        "div",
        { class: "red", role: "alert" },

        h("strong", {}, "Cảnh báo: "),

        w.message,

        " Đây chỉ là bản nháp; chưa có nội dung nào được chia sẻ cho đến khi bạn nhấn Lưu.",
      )
    : null;

const violationsBox = (list) =>
  list?.length
    ? h(
        "div",
        { class: "warn" },

        h("strong", {}, "Lịch trình này không vượt qua bước kiểm tra vì các vấn đề sau:"),

        h(
          "ul",
          {},
          list.map((v) => h("li", {}, `[${v.rule ?? v.code}] ${v.message}`)),
        ),
      )
    : null;

function budgetBar(spent, cap) {
  if (cap === null || cap === undefined || cap <= 0) return null;
  const pct = Math.round((spent / cap) * 100);
  const width = Math.min(Math.max(pct, 0), 100);
  const tone = pct > 100 ? "over" : pct >= 85 ? "warn" : "";
  return h(
    "div",
    {},
    h("span", { class: "budget-meta" }, `${pct}% hạn mức (${fmt(cap)})`),
    h(
      "div",
      {
        class: "budget-bar",
        role: "progressbar",
        "aria-valuenow": pct,
        "aria-valuemin": 0,
        "aria-valuemax": 100,
      },
      h("div", { class: tone ? `budget-fill ${tone}` : "budget-fill", style: `width: ${width}%` }),
    ),
  );
}

function spendingTable(sp, group = null) {
  if (!sp) {
    return h(
      "p",
      { class: "muted" },
      "Không có giá: địa điểm hoặc món ăn trong lịch trình không tồn tại.",
    );
  }

  const capOf = new Map((group?.members ?? []).map((m) => [m.userId, m.cap]));

  return h(
    "table",
    {},

    h("tr", {}, h("th", {}, "Thành viên"), h("th", {}, "Chi tiêu")),

    Object.entries(sp.perMember).map(([m, v]) =>
      h("tr", {}, h("td", {}, m), h("td", {}, fmt(v), budgetBar(v, capOf.get(m)))),
    ),

    h(
      "tr",
      {},
      h("th", {}, "Tổng chi tiêu nhóm"),
      h("th", {}, fmt(sp.total), budgetBar(sp.total, group?.total)),
    ),
  );
}

function formatItineraryText(plan) {
  const lines = [`Lịch trình ngày ${plan.date} (nhóm)`];
  plan.stops.forEach((s, idx) => {
    const place = details.get(s.placeId);
    const label = place
      ? `${place.name}${place.district ? ` (${place.district})` : ""}`
      : s.placeId;
    lines.push(`${idx + 1}. ${s.start}–${s.end} ${label}`);
    for (const it of s.items ?? []) {
      const item = place?.menu?.find((m) => m.id === it.itemId);
      lines.push(`   - ${item?.name ?? it.itemId} ×${it.qty} (${it.memberId})`);
    }
  });
  if (plan.spending) {
    lines.push("");
    for (const [m, v] of Object.entries(plan.spending.perMember)) {
      lines.push(`- ${m}: ${fmt(v)}`);
    }
    lines.push(`Tổng nhóm: ${fmt(plan.spending.total)}`);
  }
  return lines.join("\n");
}

function formatElapsed(sec) {
  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function aiProgressCard() {
  const job = state.aiJob;
  if (!job) return null;
  const stageText =
    job.elapsed >= 25 ? job.stages[2] : job.elapsed >= 8 ? job.stages[1] : job.stages[0];
  return h(
    "div",
    { class: "card ai-progress", role: "status", "aria-live": "polite" },
    h(
      "div",
      { class: "row" },
      h("strong", {}, `${stageText} (${formatElapsed(job.elapsed)})`),
      h(
        "button",
        {
          type: "button",
          onclick: () => job.controller.abort(),
        },
        "Hủy yêu cầu",
      ),
    ),
    h("div", { class: "ai-bar", "aria-hidden": "true" }, h("div", { class: "ai-bar-fill" })),
  );
}

async function runAiJob(stages, fn) {
  if (state.aiJob) return;
  const controller = new globalThis.AbortController();
  const jobId = ++aiJobSeq;
  const startedTab = state.tab;
  const job = { controller, elapsed: 0, stages, jobId };
  state.aiJob = job;
  const timer = globalThis.setInterval(() => {
    if (state.aiJob?.jobId !== jobId) return;
    job.elapsed += 1;
    const node = document.querySelector(".ai-progress strong");
    if (node) {
      const stageText = job.elapsed >= 25 ? stages[2] : job.elapsed >= 8 ? stages[1] : stages[0];
      node.textContent = `${stageText} (${formatElapsed(job.elapsed)})`;
    }
  }, 1000);
  render();
  try {
    await fn(controller.signal);
    if (state.tab !== startedTab) {
      say("AI đã tạo xong — mở tab Lập kế hoạch để xem.", true);
    } else {
      say("");
    }
  } catch (e) {
    if (e?.name === "AbortError" || controller.signal.aborted) {
      say("Đã hủy yêu cầu AI.", true);
    } else {
      say(e.message);
    }
  } finally {
    globalThis.clearInterval(timer);
    if (state.aiJob?.jobId === jobId) {
      state.aiJob = null;
      if (state.tab === startedTab) {
        render();
      }
    }
  }
}

async function viewPlan(root) {
  if (!state.userId) return needSignIn(root);

  const groups = await loadGroups();

  root.append(h("h2", {}, "Lập kế hoạch trong ngày"));

  if (groups.length === 0) {
    return root.append(h("p", { class: "muted" }, "Vui lòng tạo hoặc tham gia một nhóm trước."));
  }

  root.append(groupPicker(groups, render));

  const date = h("input", {
    id: "p-date",
    type: "date",
    required: true,
    value: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
  });

  const prefs = h("input", {
    id: "p-prefs",
    placeholder: "Ví dụ: cà phê, hoạt động ngoài trời",
    size: 30,
  });

  const ask = h(
    "button",
    { class: "primary", disabled: Boolean(state.aiJob) },
    "Yêu cầu AI lập kế hoạch",
  );
  const from = h("input", { id: "p-from", type: "time", value: "08:00" });
  const to = h("input", { id: "p-to", type: "time", value: "21:00" });
  const startPicker = placePicker({ id: "p-start", placeholder: "Không bắt buộc" });

  root.append(
    h(
      "form",
      {
        class: "card row",
        onsubmit: (e) => {
          e.preventDefault();
          const preferences = prefs.value
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          runAiJob(
            [
              "Đang lọc địa điểm theo sở thích và ngân sách…",
              "Đang kiểm tra giờ mở cửa và thời tiết…",
              "AI vẫn đang hoàn tất danh sách đề xuất…",
            ],
            async (signal) => {
              const p = await api(
                "POST",
                `/groups/${state.groupId}/proposals`,
                {
                  date: date.value,
                  preferences,
                  hours: { from: from.value, to: to.value },
                  startPlaceId: startPicker.resolveId() || undefined,
                },
                {},
                { signal },
              );
              state.proposal = { ...p, marks: {} };
              state.draft = null;
            },
          );
        },
      },

      field("Ngày", date),
      field("Sở thích / Yêu cầu", prefs),
      field("Từ giờ", from),
      field("Đến giờ", to),
      field("Điểm xuất phát", startPicker.el),
      ask,

      h(
        "button",
        {
          type: "button",
          onclick: act(async () => {
            const plan = await api("POST", `/groups/${state.groupId}/plans/manual`, {
              date: date.value,
            });

            const g = await api("GET", `/groups/${state.groupId}`);

            state.draft = {
              plan,
              group: g,
              stops: structuredClone(plan.stops),
              members: g.memberIds,
              key: crypto.randomUUID(),
              dirty: false,
              conflictDraft: null,
            };

            state.proposal = null;

            say("");
            render();
          }),
        },
        "Lập thủ công (không dùng AI)",
      ),
    ),
  );

  const prog = aiProgressCard();
  if (prog) root.append(prog);

  await draftList(root);

  if (state.draft) {
    await renderDraft(root);
  } else if (state.proposal) {
    renderProposal(root);
  }

  await renderSaved(root);
}

function renderProposal(root) {
  const p = state.proposal;

  const mark = (id, what) => {
    p.marks[id] = p.marks[id] === what ? undefined : what;
    render();
  };

  const pinCount = p.places.filter((pl) => p.marks[pl.id] === "pin").length;
  const remCount = p.places.filter((pl) => p.marks[pl.id] === "remove").length;
  const restCount = p.places.length - pinCount - remCount;

  root.append(
    h(
      "section",
      { class: "card" },

      h("h3", {}, "Bước 1: Chọn địa điểm"),

      h(
        "p",
        { class: "muted" },
        `AI đề xuất ${p.places.length} địa điểm. Bạn có thể chọn "Giữ lại" nhiều địa điểm cùng lúc hoặc "Loại bỏ" những nơi không phù hợp, sau đó xác nhận. Lịch trình chưa được tạo ở bước này.`,
      ),

      warningBox(p.warning),

      p.places.map((pl) =>
        h(
          "div",
          { class: "row" },

          h("strong", {}, pl.name),

          h("span", { class: "muted" }, `${typeLabel(pl.type)} · ${pl.district}`),

          h(
            "button",
            {
              type: "button",
              class: p.marks[pl.id] === "pin" ? "on" : "",
              "aria-pressed": p.marks[pl.id] === "pin",
              onclick: () => mark(pl.id, "pin"),
            },
            "Giữ lại",
          ),

          h(
            "button",
            {
              type: "button",
              class: p.marks[pl.id] === "remove" ? "on remove" : "",
              "aria-pressed": p.marks[pl.id] === "remove",
              onclick: () => mark(pl.id, "remove"),
            },
            "Loại bỏ",
          ),
        ),
      ),

      h(
        "p",
        { class: "muted" },
        `Đã giữ lại: ${pinCount} · Loại bỏ: ${remCount} · Chưa đánh dấu: ${restCount}`,
      ),

      h(
        "button",
        {
          class: "primary",
          type: "button",
          disabled: Boolean(state.aiJob),
          onclick: () => {
            const pinned = Object.keys(p.marks).filter((id) => p.marks[id] === "pin");
            const removed = Object.keys(p.marks).filter((id) => p.marks[id] === "remove");
            runAiJob(
              [
                "AI đang xếp thứ tự và khung giờ…",
                "Đang đối chiếu giờ mở cửa và chi phí nhóm…",
                "AI vẫn đang hoàn tất lịch trình chi tiết…",
              ],
              async (signal) => {
                const plan = await api(
                  "POST",
                  `/proposals/${p.id}/confirm`,
                  { pinned, removed },
                  {},
                  { signal },
                );
                const g = await api("GET", `/groups/${state.groupId}`);
                state.draft = {
                  plan,
                  group: g,
                  stops: structuredClone(plan.stops),
                  members: g.memberIds,
                  key: crypto.randomUUID(),
                  dirty: false,
                  conflictDraft: null,
                };
                state.proposal = null;
              },
            );
          },
        },

        "Xác nhận địa điểm",
      ),
    ),
  );
}

/** Opens a draft or a saved schedule in the editor. */
async function openPlan(planId) {
  const plan = await api("GET", `/plans/${encodeURIComponent(planId)}`);
  const g = await api("GET", `/groups/${plan.groupId}`);
  state.groupId = plan.groupId;
  state.draft = {
    plan,
    group: g,
    stops: structuredClone(plan.stops),
    members: g.memberIds,
    key: crypto.randomUUID(),
    dirty: false,
    conflictDraft: null,
  };
  state.proposal = null;
  say("");
  await render();
}

async function draftList(root) {
  const { plans } = await api("GET", `/groups/${state.groupId}/drafts`);
  if (plans.length === 0) return;
  root.append(
    h(
      "section",
      { class: "card" },
      h("h3", {}, "Bản nháp bạn mở được"),
      plans.map((p) =>
        h(
          "div",
          { class: "row" },
          `Ngày ${p.date} · tạo bởi ${p.ownerId} · ${p.stops.length} điểm dừng`,
          h("button", { type: "button", onclick: act(() => openPlan(p.id)) }, "Mở"),
        ),
      ),
    ),
  );
}

async function renderDraft(root) {
  const d = state.draft;
  const isSaved = d.plan.status === "saved";

  for (const s of d.stops) {
    await placeDetail(s.placeId).catch(() => null);
  }

  const sync = async () => {
    try {
      d.plan = await api("PUT", `/plans/${d.plan.id}/stops`, {
        stops: d.stops,
        version: d.plan.version,
      });
      d.stops = structuredClone(d.plan.stops);
      d.dirty = false;
      d.conflictDraft = null;
    } catch (e) {
      if (e.status === 409 && e.problem?.current) {
        // Preserve local edits instead of silently wiping them so the user can recover or discard.
        d.conflictDraft = structuredClone(d.stops);
        d.plan = e.problem.current;
        d.stops = structuredClone(d.plan.stops);
        d.dirty = false;
        say("Người khác vừa lưu trước. Thay đổi của bạn được giữ tạm bên dưới.");
        render();
        return false;
      }
      if (e.status === 422 && e.problem?.violations) {
        d.plan = { ...d.plan, violations: e.problem.violations };
        say("Máy chủ từ chối thay đổi này. Lịch trình đã chia sẻ được giữ nguyên.");
        render();
        return false;
      }
      throw e;
    }
    return true;
  };

  // Drag and drop changes the order of the places; the time slots stay where they are.
  const move = (fromIndex, toIndex) => {
    if (fromIndex === toIndex) return;
    const slots = d.stops.map((s) => ({ start: s.start, end: s.end }));
    const [moved] = d.stops.splice(fromIndex, 1);
    d.stops.splice(toIndex, 0, moved);
    d.stops.forEach((s, i) => Object.assign(s, slots[i]));
    d.dirty = true;
    render();
  };

  const stopCard = (s, i) => {
    const place = details.get(s.placeId);
    const menu = place?.menu ?? [];

    const start = h("input", {
      type: "time",
      value: s.start,
      "aria-label": "Giờ bắt đầu",
      onchange: (e) => {
        s.start = e.target.value;
        d.dirty = true;
      },
    });

    const end = h("input", {
      type: "time",
      value: s.end,
      "aria-label": "Giờ kết thúc",
      onchange: (e) => {
        s.end = e.target.value;
        d.dirty = true;
      },
    });

    const itemSel = h(
      "select",
      { "aria-label": "Món / Dịch vụ" },

      menu.map((m) => h("option", { value: m.id }, `${m.name} (${fmt(m.price)})`)),
    );

    const memSel = h(
      "select",
      { "aria-label": "Dành cho thành viên" },

      d.members.map((m) => h("option", { value: m }, m)),
    );

    return h(
      "div",
      {
        class: "card",
        ondragover: (e) => e.preventDefault(),
        ondrop: (e) => {
          e.preventDefault();
          const fromIndex = Number(e.dataTransfer.getData("text/plain"));
          if (Number.isInteger(fromIndex) && d.stops[fromIndex]) move(fromIndex, i);
        },
      },

      h(
        "div",
        { class: "row" },

        h(
          "span",
          {
            class: "drag-handle",
            draggable: "true",
            title: "Kéo để đổi thứ tự",
            ondragstart: (e) => e.dataTransfer.setData("text/plain", String(i)),
          },
          "⠿ Kéo",
        ),

        h(
          "button",
          {
            type: "button",
            class: "icon-btn",
            "aria-label": "Đưa điểm dừng lên trên",
            title: "Lên",
            disabled: i === 0,
            onclick: () => move(i, i - 1),
          },
          "↑",
        ),

        h(
          "button",
          {
            type: "button",
            class: "icon-btn",
            "aria-label": "Đưa điểm dừng xuống dưới",
            title: "Xuống",
            disabled: i === d.stops.length - 1,
            onclick: () => move(i, i + 1),
          },
          "↓",
        ),

        h("strong", {}, place?.name ?? s.placeId),

        start,
        "đến",
        end,

        h(
          "button",
          {
            type: "button",
            onclick: () => {
              const prev = structuredClone(d.stops);
              d.stops.splice(i, 1);
              d.dirty = true;
              render();
              say("Đã xóa điểm dừng.", true, {
                label: "Hoàn tác",
                onClick: () => {
                  if (!state.draft) return;
                  state.draft.stops = prev;
                  state.draft.dirty = true;
                  say("Đã khôi phục điểm dừng.", true);
                  render();
                },
              });
            },
          },
          "Xóa điểm dừng",
        ),

        reportControl(d.plan.id, s.placeId),
      ),

      s.items.length
        ? h(
            "table",
            {},

            s.items.map((it, j) =>
              h(
                "tr",
                {},

                h("td", {}, menu.find((m) => m.id === it.itemId)?.name ?? it.itemId),

                h("td", {}, it.memberId),

                h(
                  "td",
                  {},
                  h("input", {
                    type: "number",
                    min: 1,
                    max: 20,
                    value: it.qty,
                    "aria-label": "Số lượng",
                    onchange: (e) => {
                      it.qty = Number(e.target.value);
                      d.dirty = true;
                    },
                  }),
                ),

                h(
                  "td",
                  {},
                  h(
                    "button",
                    {
                      type: "button",
                      onclick: () => {
                        const prev = structuredClone(d.stops);
                        s.items.splice(j, 1);
                        d.dirty = true;
                        render();
                        say("Đã xóa món / dịch vụ.", true, {
                          label: "Hoàn tác",
                          onClick: () => {
                            if (!state.draft) return;
                            state.draft.stops = prev;
                            state.draft.dirty = true;
                            say("Đã khôi phục món / dịch vụ.", true);
                            render();
                          },
                        });
                      },
                    },
                    "Xóa",
                  ),
                ),
              ),
            ),
          )
        : h("p", { class: "muted" }, "Chưa có món / dịch vụ nào."),

      menu.length
        ? h(
            "div",
            { class: "row" },

            itemSel,
            memSel,

            h(
              "button",
              {
                type: "button",
                onclick: () => {
                  s.items.push({
                    itemId: itemSel.value,
                    memberId: memSel.value,
                    qty: 1,
                  });
                  d.dirty = true;

                  render();
                },
              },
              "Thêm món / dịch vụ",
            ),
          )
        : null,
    );
  };

  const addStop = act(async (rawId) => {
    const placeId = String(rawId ?? "").trim();
    if (!placeId) return;

    await placeDetail(placeId); // throws a clear error for an unknown id, before adding it

    const { start, end } = nextStopSlot(d.stops);
    d.stops.push({ placeId, start, end, items: [] });
    d.dirty = true;

    render();
  });

  const stopPicker = placePicker({
    id: "new-stop-place",
    ariaLabel: "Tìm điểm dừng để thêm",
    placeholder: "Gõ tên địa điểm, loại, quận hoặc mã (vd: Dinh Độc Lập, cafe, p001)…",
    onPick: (p) => addStop(p.id),
  });

  root.append(
    h(
      "section",
      { class: "card" },

      h("h3", {}, isSaved ? "Sửa lịch trình đã lưu" : "Bước 2: Kiểm tra, chỉnh sửa và lưu"),

      h(
        "p",
        { class: "muted" },
        isSaved
          ? "Cả nhóm đang xem lịch trình này. Thay đổi chỉ được nhận khi vượt qua bước kiểm tra."
          : "Bản nháp chỉ người tạo và người được mời cùng sửa thấy. Cả nhóm chỉ thấy sau khi Lưu.",
      ),

      warningBox(d.plan.warning),

      d.conflictDraft
        ? h(
            "div",
            { class: "conflict-banner", role: "alert" },
            h(
              "strong",
              {},
              `Phát hiện xung đột phiên bản: bản của bạn có ${d.conflictDraft.length} điểm dừng, bản mới nhất trên máy chủ có ${d.stops.length} điểm dừng (version ${d.plan.version}).`,
            ),
            h(
              "div",
              { class: "row" },
              h(
                "button",
                {
                  type: "button",
                  onclick: () => {
                    d.stops = structuredClone(d.conflictDraft);
                    d.conflictDraft = null;
                    d.dirty = true;
                    say("Đã áp dụng lại thay đổi của bạn lên phiên bản mới nhất.", true);
                    render();
                  },
                },
                "Áp dụng lại thay đổi của tôi lên bản mới",
              ),
              h(
                "button",
                {
                  type: "button",
                  onclick: () => {
                    d.conflictDraft = null;
                    say("Đã giữ nguyên bản mới nhất.", true);
                    render();
                  },
                },
                "Giữ bản mới nhất",
              ),
            ),
          )
        : null,

      violationsBox(d.plan.violations),

      d.plan.ownerId === state.userId
        ? (() => {
            const available = d.members.filter(
              (m) => m !== d.plan.ownerId && !(d.plan.editorIds ?? []).includes(m),
            );
            const editorSelect = h(
              "select",
              {
                id: "editor-id",
                "aria-label": "Chọn thành viên để cùng sửa",
                disabled: available.length === 0,
              },
              available.length === 0
                ? h("option", { value: "" }, "Đã mời hết thành viên")
                : available.map((m) => h("option", { value: m }, m)),
            );
            return h(
              "div",
              { class: "row" },
              editorSelect,
              h(
                "button",
                {
                  type: "button",
                  disabled: available.length === 0,
                  onclick: act(async () => {
                    const userId = editorSelect.value;
                    if (!userId) return;
                    d.plan = await api("POST", `/plans/${d.plan.id}/editors`, { userId });
                    say(`Đã mời ${userId} cùng sửa lịch trình này.`, true);
                    render();
                  }),
                },
                "Mời cùng sửa",
              ),
              d.plan.editorIds?.length
                ? h("span", { class: "muted" }, `Đang cùng sửa: ${d.plan.editorIds.join(", ")}`)
                : null,
            );
          })()
        : null,

      d.stops.map(stopCard),

      reportList(d.plan.id),

      h(
        "div",
        { class: "row" },

        stopPicker.el,

        h(
          "button",
          {
            type: "button",
            onclick: () => addStop(stopPicker.resolveId()),
          },
          "Thêm điểm dừng",
        ),
      ),

      h("h3", {}, "Chi tiêu của từng thành viên"),

      d.dirty
        ? h(
            "p",
            { class: "warn" },
            "Có thay đổi chưa đồng bộ — nhấn “Tính toán lại” (hoặc Lưu) để cập nhật chi phí và kiểm tra quy tắc.",
          )
        : null,

      spendingTable(d.plan.spending, d.group),

      h(
        "div",
        { class: "row" },

        isSaved
          ? null
          : h(
              "button",
              {
                type: "button",
                onclick: act(async () => {
                  if (!(await sync())) return;

                  say("Đã tính toán lại chi phí.", true);
                  render();
                }),
              },
              "Tính toán lại",
            ),

        isSaved
          ? h(
              "button",
              {
                type: "button",
                class: "primary",
                onclick: act(async () => {
                  if (!(await sync())) return;
                  say("Đã lưu thay đổi cho cả nhóm.", true);
                  render();
                }),
              },
              "Lưu thay đổi",
            )
          : d.plan.ownerId === state.userId
            ? h(
                "button",
                {
                  type: "button",
                  class: "primary",
                  onclick: act(async () => {
                    try {
                      if (!(await sync())) return;

                      // Nội dung hiển thị chính là nội dung được kiểm tra.
                      const r = await api(
                        "POST",
                        `/plans/${d.plan.id}/save`,
                        { confirmed: true },
                        { "Idempotency-Key": d.key },
                      );

                      say(`Đã lưu và chia sẻ với ${r.sharedWith.length} thành viên.`, true);

                      state.draft = null;
                    } catch (e) {
                      if (e.status === 422 && e.problem?.violations) {
                        d.plan = {
                          ...d.plan,
                          violations: e.problem.violations,
                        };

                        say(
                          "Không thể lưu: hệ thống phát hiện các vấn đề như danh sách phía trên. Chưa có nội dung nào được chia sẻ.",
                        );
                      } else {
                        throw e;
                      }
                    }

                    render();
                  }),
                },
                "Lưu và chia sẻ",
              )
            : null,
      ),
    ),
  );
}

async function renderSaved(root) {
  const [{ plans }, group] = await Promise.all([
    api("GET", `/groups/${state.groupId}/plans`),
    api("GET", `/groups/${state.groupId}`).catch(() => null),
  ]);

  root.append(h("h2", {}, "Các lịch trình đã lưu của nhóm"));

  if (plans.length === 0) {
    return root.append(
      h("p", { class: "muted" }, "Nhóm chưa có lịch trình nào được lưu và chia sẻ."),
    );
  }

  for (const p of plans) {
    for (const s of p.stops) {
      await placeDetail(s.placeId).catch(() => null);
    }

    root.append(
      h(
        "section",
        { class: "card" },

        h("h3", {}, `Lịch trình ngày ${p.date} (tạo bởi ${p.ownerId})`),

        h(
          "ol",
          {},

          p.stops.map((s) =>
            h("li", {}, `${s.start}–${s.end} ${details.get(s.placeId)?.name ?? s.placeId}`),
          ),
        ),

        spendingTable(p.spending, group),

        h(
          "div",
          { class: "row" },
          p.ownerId === state.userId || p.editorIds.includes(state.userId)
            ? h("button", { type: "button", onclick: act(() => openPlan(p.id)) }, "Sửa")
            : null,
          h(
            "button",
            {
              type: "button",
              onclick: async () => {
                const text = formatItineraryText(p);
                try {
                  await globalThis.navigator?.clipboard?.writeText(text);
                  say("Đã sao chép lịch trình để gửi Zalo/Messenger.", true);
                } catch {
                  say("Không tự sao chép được — hãy thử in PDF.", false);
                }
              },
            },
            "Sao chép lịch trình",
          ),
          h(
            "button",
            {
              type: "button",
              onclick: () => globalThis.print?.(),
            },
            "In / Lưu PDF",
          ),
        ),
        reportList(p.id),
      ),
    );
  }
}

const REPORT_KINDS = {
  closed: "Đã đóng cửa",
  wrong_price: "Giá sai",
  too_far: "Quá xa",
  not_a_fit: "Không phù hợp",
};

function reportControl(planId, placeId) {
  const kind = h(
    "select",
    { "aria-label": "Loại báo cáo" },
    Object.entries(REPORT_KINDS).map(([value, label]) => h("option", { value }, label)),
  );
  const detailsEl = h(
    "details",
    { class: "report-toggle" },
    h("summary", {}, "Báo lỗi"),
    h(
      "div",
      { class: "row" },
      kind,
      h(
        "button",
        {
          type: "button",
          onclick: act(async () => {
            await api("POST", `/plans/${encodeURIComponent(planId)}/reports`, {
              placeId,
              kind: kind.value,
            });
            detailsEl.open = false;
            say("Đã gửi báo cáo.", true);
          }),
        },
        "Gửi báo lỗi",
      ),
    ),
  );
  return detailsEl;
}

// Danh sách báo cáo của lịch trình này, kèm mã lượt chạy để tìm trong log.
function reportList(planId) {
  const box = h("div");

  return h(
    "div",
    {},
    h(
      "button",
      {
        type: "button",
        onclick: act(async () => {
          const { reports } = await api("GET", `/plans/${encodeURIComponent(planId)}/reports`);
          box.replaceChildren(
            ...(reports.length === 0
              ? [h("p", { class: "muted" }, "Chưa có báo cáo nào.")]
              : reports.map((r) =>
                  h(
                    "p",
                    {},
                    `${r.placeId} · ${REPORT_KINDS[r.kind] ?? r.kind} · ${r.userId} · log id: ${r.runId}`,
                  ),
                )),
          );
        }),
      },
      "Xem danh sách báo cáo",
    ),
    box,
  );
}

// ---------- Đã ghé thăm (want-to-go, check-in, bản đồ các chuyến thăm) ----------

/** The visited places drawn by their coordinates, north up. Built as SVG nodes, no third party. */
function visitMap(visits) {
  const points = [
    ...new Map(visits.filter((v) => v.lat !== null).map((v) => [v.placeId, v])).values(),
  ];
  if (points.length === 0) return null;
  const node = (tag, attrs, text) => {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    if (text) el.textContent = text;
    return el;
  };
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const span = Math.max(
    Math.max(...lats) - Math.min(...lats),
    Math.max(...lngs) - Math.min(...lngs),
    0.01,
  );
  const midLat = (Math.max(...lats) + Math.min(...lats)) / 2;
  const midLng = (Math.max(...lngs) + Math.min(...lngs)) / 2;
  const svg = node("svg", {
    viewBox: "0 0 600 400",
    class: "visit-map",
    role: "img",
    "aria-label": "Bản đồ các địa điểm đã ghé",
  });
  for (const p of points) {
    const x = 300 + ((p.lng - midLng) / span) * 210;
    const y = 200 - ((p.lat - midLat) / span) * 140;
    svg.append(
      node("circle", { cx: x, cy: y, r: 6, fill: "#c0392b" }),
      node(
        "text",
        { x, y: y - 10, "font-size": 12, "text-anchor": "middle", fill: "currentColor" },
        p.name,
      ),
    );
  }
  return svg;
}

async function viewVisits(root) {
  if (!state.userId) return needSignIn(root);

  const [{ wantToGo }, { visits }, allPlaces] = await Promise.all([
    api("GET", "/me/want-to-go"),
    api("GET", "/me/visits"),
    loadAllPlaces().catch(() => []),
  ]);
  const placeNames = new Map(allPlaces.map((p) => [p.id, p.name]));
  const mapEl = visitMap(visits);

  root.append(
    h("h2", {}, "Đã ghé thăm"),

    h("h3", {}, "Muốn đến"),
    wantToGo.length === 0
      ? h("p", { class: "muted" }, "Chưa có địa điểm nào trong danh sách muốn đến.")
      : h(
          "ul",
          {},
          wantToGo.map((id) =>
            h("li", {}, placeNames.has(id) ? `${placeNames.get(id)} (${id})` : id),
          ),
        ),

    h("h3", {}, "Bản đồ các chuyến thăm"),
    ...(mapEl ? [mapEl] : []),
    visits.length === 0
      ? h("p", { class: "muted" }, "Bạn chưa check-in ở địa điểm nào.")
      : h(
          "table",
          {},
          h(
            "tr",
            {},
            h("th", {}, "Địa điểm"),
            h("th", {}, "Quận"),
            h("th", {}, "Toạ độ"),
            h("th", {}, "Thời gian"),
          ),
          visits.map((v) =>
            h(
              "tr",
              {},
              h("td", {}, v.name),
              h("td", {}, v.district ?? "—"),
              h("td", {}, v.lat !== null ? `${v.lat.toFixed(4)}, ${v.lng.toFixed(4)}` : "—"),
              h("td", {}, new Date(v.at).toLocaleString("vi-VN")),
            ),
          ),
        ),
  );
}

// ---------- Bài đăng (khoảnh khắc, quảng bá chờ duyệt, thích, bình luận) ----------

const STATUS_LABELS = {
  visible: "Đang hiển thị",
  pending_approval: "Chờ admin duyệt",
  rejected: "Bị từ chối",
};

const postHead = (p) =>
  h(
    "p",
    {},
    h("strong", {}, p.authorId),
    ` · ${p.kind === "promo" ? "Quảng bá" : "Khoảnh khắc"}`,
    p.placeId ? ` · ${p.placeId}` : "",
    ` · ${new Date(p.createdAt).toLocaleString("vi-VN")}`,
  );

function postCard(p) {
  const comment = h("input", { maxlength: 300, "aria-label": "Bình luận", required: true });
  const path = `/posts/${encodeURIComponent(p.id)}`;

  return h(
    "div",
    { class: "card" },
    postHead(p),
    h("p", {}, p.text),
    h(
      "button",
      {
        type: "button",
        disabled: !state.userId,
        onclick: act(async () => {
          await api("POST", `${path}/${p.likedByMe ? "unlike" : "like"}`);
          render();
        }),
      },
      `${p.likedByMe ? "Bỏ thích" : "Thích"} (${p.likeCount})`,
    ),
    p.comments.map((c) => h("p", { class: "muted" }, `${c.authorId}: ${c.text}`)),
    state.userId
      ? h(
          "form",
          {
            class: "row",
            onsubmit: act(async () => {
              await api("POST", `${path}/comments`, { text: comment.value });
              render();
            }),
          },
          comment,
          h("button", {}, "Gửi bình luận"),
        )
      : null,
  );
}

function newPostForm(isBusiness) {
  const kind = h(
    "select",
    {},
    h("option", { value: "moment" }, "Khoảnh khắc"),
    isBusiness ? h("option", { value: "promo" }, "Quảng bá (doanh nghiệp, cần duyệt)") : null,
  );
  const text = h("textarea", { maxlength: 500, rows: 3, required: true });
  const place = placePicker({
    placeholder: "Gõ tên hoặc mã địa điểm (không bắt buộc)…",
  });

  return h(
    "form",
    {
      class: "card",
      onsubmit: act(async () => {
        await loadAllPlaces().catch(() => null);
        const placeId = place.resolveId();
        const post = await api("POST", "/posts", {
          kind: kind.value,
          text: text.value,
          ...(placeId ? { placeId } : {}),
        });
        await render();
        say(post.status === "visible" ? "Đã đăng." : "Đã gửi, đang chờ duyệt.", true);
      }),
    },
    field("Loại bài", kind),
    field("Nội dung", text),
    field("Địa điểm (không bắt buộc)", place.el),
    h("button", { class: "primary" }, "Đăng bài"),
  );
}

const moderateButton = (p, decision, label) =>
  h(
    "button",
    {
      type: "button",
      onclick: act(async () => {
        await api("POST", `/posts/${encodeURIComponent(p.id)}/${decision}`);
        render();
      }),
    },
    label,
  );

async function viewPosts(root) {
  const { posts } = await api("GET", "/posts");
  root.append(h("h2", {}, "Bài đăng"));

  if (state.userId) {
    const [me, mine] = await Promise.all([api("GET", "/me"), api("GET", "/me/posts")]);
    root.append(newPostForm(me.isBusiness === true));

    if (me.isAdmin) {
      const pending = (await api("GET", "/posts/pending")).posts;
      root.append(
        h("h3", {}, "Chờ duyệt"),
        ...(pending.length === 0
          ? [h("p", { class: "muted" }, "Không có bài nào chờ duyệt.")]
          : pending.map((p) =>
              h(
                "div",
                { class: "card" },
                postHead(p),
                h("p", {}, p.text),
                moderateButton(p, "approve", "Duyệt"),
                moderateButton(p, "reject", "Từ chối"),
              ),
            )),
      );
    }

    const hidden = mine.posts.filter((p) => p.status !== "visible");
    if (hidden.length) {
      root.append(
        h("h3", {}, "Bài của bạn chưa hiển thị"),
        ...hidden.map((p) => h("p", { class: "card" }, `${STATUS_LABELS[p.status]}: ${p.text}`)),
      );
    }
  }

  root.append(
    h("h3", {}, "Bảng tin"),
    ...(posts.length === 0
      ? [h("p", { class: "muted" }, "Chưa có bài đăng nào.")]
      : posts.map(postCard)),
  );
}

// ---------- Bạn đồng hành (opt-in, điểm phù hợp AI, chặn/báo cáo) ----------

async function viewCompanions(root) {
  if (!state.userId) return needSignIn(root);
  const data = await api("GET", "/companions");
  root.append(h("h2", {}, "Bạn đồng hành"));

  root.append(
    h(
      "div",
      { class: "card row" },
      h(
        "span",
        {},
        data.optIn
          ? "Bạn đang bật hiển thị để tìm bạn đồng hành."
          : "Bạn đang ẩn khỏi danh sách bạn đồng hành.",
      ),
      h(
        "button",
        {
          type: "button",
          class: data.optIn ? "" : "primary",
          onclick: act(async () => {
            await api("PUT", "/me/companion-opt-in", { optIn: !data.optIn });
            say(data.optIn ? "Đã tắt hiển thị." : "Đã bật tìm bạn đồng hành.", true);
            render();
          }),
        },
        data.optIn ? "Tắt hiển thị" : "Bật tham gia (Opt-in)",
      ),
    ),
  );

  root.append(
    h("h3", {}, "Gợi ý phù hợp"),
    ...(data.matches.length === 0
      ? [h("p", { class: "muted" }, "Chưa có thành viên phù hợp nào bật tham gia.")]
      : data.matches.map((m) => {
          const reasonInput = h("input", {
            maxlength: 300,
            placeholder: "Lý do báo cáo",
            "aria-label": `Lý do báo cáo ${m.userId}`,
            required: true,
          });
          return h(
            "div",
            { class: "card" },
            h(
              "p",
              {},
              h("strong", {}, m.userId),
              ` · Độ phù hợp: ${m.matchScore}/100 (${m.scoredBy === "model" ? "AI" : "Fallback"})`,
            ),
            h("p", { class: "muted" }, m.reason),
            m.sharedInterests.length
              ? h("p", {}, `Sở thích chung: ${m.sharedInterests.join(", ")}`)
              : null,
            m.sharedPlaces.length
              ? h("p", {}, `Địa điểm chung: ${m.sharedPlaces.join(", ")}`)
              : null,
            h(
              "div",
              { class: "row" },
              h(
                "button",
                {
                  type: "button",
                  onclick: act(async () => {
                    await api("POST", `/companions/${encodeURIComponent(m.userId)}/block`);
                    say(`Đã chặn ${m.userId}.`, true);
                    render();
                  }),
                },
                "Chặn",
              ),
              h(
                "form",
                {
                  class: "row",
                  onsubmit: act(async () => {
                    await api("POST", `/companions/${encodeURIComponent(m.userId)}/report`, {
                      reason: reasonInput.value,
                    });
                    reasonInput.value = "";
                    say(`Đã báo cáo ${m.userId}.`, true);
                  }),
                },
                reasonInput,
                h("button", {}, "Báo cáo"),
              ),
            ),
          );
        })),
  );
}

const views = {
  search: viewSearch,
  interests: viewInterests,
  group: viewGroup,
  plan: viewPlan,
  visits: viewVisits,
  posts: viewPosts,
  companions: viewCompanions,
};

async function render() {
  keepSession();
  renderHeader();

  const main = $("#main");
  const root = h("div");

  try {
    await views[state.tab](root);
  } catch (e) {
    say(e.message);
  }

  main.replaceChildren(root);
}

if (location.hash.startsWith("#join=")) {
  state.tab = "group";
}

render();
