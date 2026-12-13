# PA#3: việc cần làm để nộp

Hạn nộp: **22:00 Chủ nhật 13/12/2026** (đề bài mới; rubric cũ ghi 10/12). Bộ request dev do giảng viên đăng **thứ Hai 7/12**. Code đã nằm trên `main` (PR #7).

## Làm ngay, không phụ thuộc dữ liệu

1. **Deploy web** lên nơi chạy Node liên tục (gợi ý Render), không dùng Vercel vì dữ liệu nằm trong bộ nhớ.
   - Chạy bằng `npm ci && npm start`.
   - Đặt biến môi trường trên máy chủ: `NODE_ENV=production`, `SEED_USERS` (4 tài khoản dạng `id:mật khẩu`), `MODEL_PROVIDER`, `MODEL_NAME`, `MODEL_API_KEY`, `DATA_DIR`. Không đưa các giá trị này vào git.
   - Thử đăng nhập, tạo nhóm, tìm một địa điểm.
   - Điền URL và 4 tài khoản vào `PA3.md`. Web phải chạy đến hết đợt chấm PA#4.
2. **Review code PR #7** và điền mục 5 trong `AI-LOG.md` (đã đọc gì, sửa hay từ chối gì).
3. **Lấy khoá model** (Gemini) và chỉ để ở biến môi trường của máy chủ.

## Sau khi có bộ dev (thứ Hai 7/12)

4. ~~Tải bộ dev và chỉnh code theo định dạng thật.~~ Xong: `travel-eval/` nằm trong repo nguyên bản, `data/shared` là dữ liệu owner ở commit `50d277c`, code đọc đúng định dạng request, plan và tool-log.
5. ~~Chạy với model thật rồi chạy `eval.mjs`~~ Xong một phần: đã chạy với `gemini-3.5-flash-lite` ra `runs/dev-1/` (`9/12` ok, `0` violations trên 9 plan, `3` `MISSING_PLAN` ở `d07`–`d09`); cần commit `runs/dev-1/` (`plans.jsonl`, `tool-log.jsonl`, `summary.json`, `eval.json`, `eval-report.txt`). Không sửa `eval.mjs` hay dữ liệu.
6. ~~Điền README: tên model, phiên bản dataset, chi phí mỗi kế hoạch (có phép tính).~~ Đã cập nhật trong `README.md`.
7. Điền điểm tự đánh giá trong `SELF_ASSESSMENT_REPORT.md`, ghi thật cả phần chưa làm được.

## Nộp

8. Quay video tối đa 5 phút: một kế hoạch nhóm từ lúc hỏi agent đến Save trên web đã deploy. Dán link vào `PA3.md`.
9. Gắn tag `pa3` trên commit cuối cùng của `main`, rồi push tag. Repo phải để public.
10. Nén toàn bộ repo (kèm `.git`) thành `<MSSV1>-<MSSV2>_<tổng điểm>.zip` (MSSV xếp tăng dần, tổng điểm là số bạn tự chấm). Nộp từ tài khoản `@student.hcmus.edu.vn`.

## Lưu ý chung

- Nếu một lịch đến được nhóm mà không qua Save, hoặc agent không có giới hạn, thì tiêu chí 2, 3 và 4 bị 0 điểm. Code hiện tại đã chặn cả hai, nên đừng sửa các test liên quan.
- Không sửa test cho khớp code, và không sửa `eval.mjs` hay dữ liệu.
- Nộp trễ bị trừ điểm: tới 2 giờ mất 20%, từ 2 đến 24 giờ mất 50%, quá 24 giờ không nhận.
