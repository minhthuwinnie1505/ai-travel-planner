# AI Travel Planner — Bộ dữ liệu địa điểm TP.HCM

Bộ dữ liệu dùng chung cho các team (lớp 2609-AWAD-23KTPM1), do nhóm product owner (Lê Nhựt Duy, Nguyễn Thành Dâng, Trương Thành Đạt) công bố.

- Ngày kiểm tra: **24/11/2026**.
- Thấy giờ mở cửa hoặc giá bị sai: báo dưới bài đăng *"AI Travel Planner — questions for the product owners"* trong group Facebook của môn (`#AWAD23KTPM1`), kèm `id` của địa điểm.

## Các file

| File | Nội dung | Tool dùng tới |
| --- | --- | --- |
| `places.json` | 150 địa điểm: loại, quận, địa chỉ, toạ độ, mô tả, giờ mở cửa từng ngày, giá vé, trong nhà/ngoài trời, mức giá, sở thích, nguồn | `search_places` |
| `menu_items.json` | 602 món hoặc loại vé, giá là số nguyên VND, nối với địa điểm qua `place_id` | `get_menu`, `compute_cost` |
| `travel_time_matrix.json` | Thời gian đi xe máy (phút) và quãng đường (mét) giữa mọi cặp địa điểm | `get_travel_time` |

Tất cả là JSON, mã hoá UTF-8.

## Loại địa điểm (12 loại)

| `category` | `category_vi` | Số lượng |
| --- | --- | --- |
| `museum` | Bảo tàng | 12 |
| `landmark` | Địa danh & công trình | 12 |
| `religious_site` | Chùa, nhà thờ, đền | 12 |
| `park_nature` | Công viên & thiên nhiên | 10 |
| `entertainment` | Vui chơi giải trí | 11 |
| `art_culture` | Nghệ thuật, workshop & show | 9 |
| `shopping_mall` | Trung tâm thương mại | 11 |
| `market` | Chợ | 13 |
| `street_food` | Ăn vặt & quán bình dân | 20 |
| `restaurant` | Nhà hàng | 15 |
| `cafe` | Cà phê & trà | 18 |
| `nightlife` | Bar & về đêm | 7 |

## `places.json`

Một mảng 150 object. Ví dụ rút gọn:

```json
{
  "id": "p001",
  "name": "Bảo tàng Chứng tích Chiến tranh",
  "name_en": "War Remnants Museum",
  "category": "museum",
  "category_vi": "Bảo tàng",
  "district": "Quận 3",
  "address": "28 Võ Văn Tần, phường Xuân Hòa, Quận 3, TP.HCM",
  "lat": 10.7795,
  "lon": 106.692,
  "coord_precision": "poi",
  "description": "Bảo tàng trưng bày hình ảnh, hiện vật về hậu quả các cuộc chiến tranh…",
  "indoor_outdoor": "indoor",
  "ticket_price_vnd": 60000,
  "price_level": 2,
  "typical_duration_min": 120,
  "opening_hours": { "mon": [["07:30", "17:30"]], "…": "…", "sun": [["07:30", "17:30"]] },
  "opening_hours_note": "Mở cửa hằng ngày; quầy vé đóng lúc 17:00.",
  "interests": ["history", "culture"],
  "sources": [{ "url": "https://ticket.baotangchungtichchientranh.vn/", "covers": ["prices", "menu"] }]
}
```

| Trường | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `id` | string | `p001`…`p150`, cố định, dùng làm khoá |
| `name` | string | Tên tiếng Việt |
| `name_en` | string \| null | Tên tiếng Anh; `null` ở 12 điểm không có tên tiếng Anh |
| `category`, `category_vi` | string | Xem bảng ở trên |
| `district` | string | **Tên quận cũ** (Quận 1, Bình Thạnh, Thủ Đức (Quận 2)…) như mọi người vẫn gọi; có 20 giá trị khác nhau |
| `address` | string | Địa chỉ đầy đủ |
| `lat`, `lon` | number | Toạ độ WGS84 (cùng hệ với OpenStreetMap, Google Maps) |
| `coord_precision` | `"poi"` \| `"street"` | `poi` = đúng toà nhà hoặc lối vào; `street` = chỉ biết tới tên đường (5 điểm: p054, p055, p059, p061, p062) |
| `description` | string | Mô tả ngắn 1–2 câu, dùng được để hiển thị |
| `indoor_outdoor` | `"indoor"` \| `"outdoor"` | Dùng cho luật né mưa: chặn điểm `outdoor` khi khả năng mưa trên 60% |
| `ticket_price_vnd` | integer | Giá vé người lớn; `0` = vào cửa miễn phí (kể cả nhà hàng, quán cà phê). **Xem mục "Lưu ý khi tính tiền"** |
| `price_level` | 1–4 | Mức chi tiêu thường gặp mỗi người: 1 < 50k, 2 = 50–150k, 3 = 150–400k, 4 > 400k VND |
| `typical_duration_min` | integer | Thời gian tham quan thường mất (phút) |
| `opening_hours` | object | Xem mục "Đọc giờ mở cửa" |
| `opening_hours_note` | string \| null | Ngoại lệ: ngày lễ, giờ bán vé cuối, giờ lễ… `null` ở 5 điểm |
| `interests` | string[] | Chọn trong: `history`, `culture`, `art`, `architecture`, `religion`, `nature`, `photography`, `food`, `street_food`, `cafe`, `nightlife`, `shopping`, `entertainment`, `local_life`, `family`, `music`, `view` |
| `sources` | object[] | Link đã đọc để lấy thông tin: `url` + `covers` (phần thông tin link đó cung cấp: `hours`, `prices`, `menu`, `address`, `status`). Mỗi điểm có ít nhất 1 nguồn; dùng để đối chiếu khi nghi dữ liệu sai |

### Đọc giờ mở cửa

`opening_hours` có 7 khoá `mon`, `tue`, `wed`, `thu`, `fri`, `sat`, `sun`. Mỗi khoá là danh sách khung giờ `["HH:MM", "HH:MM"]` theo **giờ Việt Nam (UTC+7)**.

| Giá trị | Nghĩa |
| --- | --- |
| `[["07:30", "17:30"]]` | Mở 07:30, đóng 17:30 |
| `[["06:00", "11:00"], ["14:00", "20:00"]]` | Mở hai buổi, nghỉ trưa |
| `[]` | Nghỉ cả ngày hôm đó |
| `[["17:00", "26:00"]]` | **Giờ đóng quá 24 = sang ngày hôm sau**: mở 17:00, đóng 02:00 sáng hôm sau. Khung này thuộc về ngày mở cửa (vd. tối thứ Bảy), không phải ngày hôm sau |
| `[["00:00", "24:00"]]` | Mở cả ngày |

Các khung trong một ngày không chồng nhau và giờ mở luôn trước giờ đóng.

## `menu_items.json`

Một mảng 602 object:

```json
{ "item_id": "p001-m1", "place_id": "p001", "name": "Vé thông thường (người lớn)", "kind": "ticket", "price_vnd": 60000 }
```

| Trường | Ý nghĩa |
| --- | --- |
| `item_id` | Khoá của món, dạng `<place_id>-m<số>` |
| `place_id` | Trỏ tới `id` trong `places.json` (mọi món đều trỏ đúng) |
| `name` | Tên món hoặc loại vé |
| `kind` | `ticket` (vé, 191 món), `food` (209), `drink` (141), `service` (dịch vụ như workshop, trò chơi; 61) |
| `price_vnd` | Số nguyên VND, ≥ 0. Không có số thập phân |

Quán ăn, cà phê, bar và trung tâm thương mại có 3–8 món. Điểm tham quan có thể chỉ có 1 món, thường là `"Vào cửa"` giá 0.

## Lưu ý khi tính tiền

**Giá vé đã nằm trong menu, đừng cộng thêm `ticket_price_vnd`.** Cả 32 điểm có vé đều có một món trong `menu_items.json` cùng giá với `ticket_price_vnd`: thường là món `kind: "ticket"`, riêng 4 xưởng gốm p059–p062 là món `kind: "service"` (giá vé chính là giá buổi làm gốm).

- Tính chi phí một điểm = **tổng các món người dùng chọn trong menu**. Nếu tính `ticket_price_vnd + các món đã chọn` thì tiền vé bị cộng hai lần.
- `ticket_price_vnd` chỉ để hiển thị nhanh ("Vé 60.000đ") hoặc lọc theo giá.

Giá là **ước tính để lên kế hoạch**, không phải báo giá. Quán chỉ có giá trên app giao đồ ăn (ShopeeFood, GrabFood) thì giá thường cao hơn giá tại quán, nên kế hoạch dựa trên các giá này sẽ ước dư, an toàn cho ngân sách. Vì vậy có vài giá số lẻ như 193.320đ.

## `travel_time_matrix.json`

```json
{
  "mode": "motorbike",
  "unit": { "minutes": "min", "distance": "m" },
  "place_ids": ["p001", "p002", "…"],
  "minutes": [[0, 8, 8, "…"], "…"],
  "distance_m": [[0, 2389, 1842, "…"], "…"]
}
```

- `place_ids[i]` ứng với hàng `i` và cột `i` của `minutes` và `distance_m`. Đi từ điểm A tới điểm B: `minutes[indexOf(A)][indexOf(B)]`. **Tra chỉ số bằng `place_ids`**, đừng giả định thứ tự trùng với `places.json`.
- `minutes`: thời gian đi xe máy, số nguyên phút, từ 3 tới 176. Đường chéo = 0.
- `distance_m`: quãng đường, số nguyên mét.
- Hai chiều A→B và B→A có thể khác nhau (đường một chiều), lệch nhau không quá 7 phút.
- Cách tính: OSRM (profile ô tô trên đường OpenStreetMap) rồi quy đổi sang xe máy theo `minutes = ceil(phút_ô_tô × 1.4 + 3)`. Hệ số 1.4 bù cho kẹt xe, 3 phút là thời gian lấy và gửi xe.

**Có 4 cặp điểm nằm chung một toà nhà, quãng đường bằng 0 m** (thời gian vẫn là 3 phút):

| Điểm | Điểm |
| --- | --- |
| p021 Landmark 81 SkyView | p069 Vincom Center Landmark 81 |
| p052 CGV Vincom Đồng Khởi | p068 Vincom Center Đồng Khởi |
| p067 Saigon Centre – Takashimaya | p131 L'Usine Saigon Centre |
| p098 Ốc Oanh | p099 Phố ẩm thực Vĩnh Khánh |

Dữ liệu này đúng, nhưng code nào chia cho quãng đường (vd. tính tốc độ) phải xử lý trường hợp 0 để không bị lỗi chia cho 0. Hai điểm chung toà nhà cũng có toạ độ gần như trùng nhau trên bản đồ.

## Quyết định của product owner (áp dụng cho mọi team)

1. **Số món trong menu.** Quán ăn, cà phê, bar, trung tâm thương mại có 3–8 món. Điểm tham quan có thể có ít hơn, tối thiểu 1 món. Một địa điểm được đưa vào lịch trình khi có giờ mở cửa và ít nhất một món.
2. **Không có show không giờ cố định.** Sân khấu chỉ mở vào ngày diễn đã được thay bằng địa điểm có giờ mở cửa cố định, để kiểm tra được điều kiện "trong giờ mở cửa".
3. **Dùng tên quận cũ** (trước đợt sắp xếp năm 2025), vì người dùng và các nguồn vẫn gọi như vậy.
4. **Giá chỉ là ước tính** (xem "Lưu ý khi tính tiền").
5. **Saigon Square xếp vào `market`**, không phải trung tâm thương mại: đây là khu sạp hàng, không có giá cố định.

## Cách thu thập dữ liệu

Mỗi địa điểm được tra cứu trên web ngày 24/11/2026: ưu tiên website và fanpage chính thức, sau đó tới app giao đồ ăn, rồi tin tức và cẩm nang du lịch 2025–2026. Giờ mở cửa và giá đều lấy từ một nguồn có trong `sources`. Không có dữ liệu nào lấy từ Google Maps hay Google Places.

## Ghi nguồn trong sản phẩm

- Dữ liệu bản đồ và đường đi: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, giấy phép ODbL. Định tuyến: [OSRM](https://project-osrm.org/).
- Thời tiết (nếu team dùng `get_weather`, không có trong thư mục này): [Open-Meteo](https://open-meteo.com/), CC BY 4.0.
