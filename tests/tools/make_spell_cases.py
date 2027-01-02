#!/usr/bin/env python3
"""Sinh dữ liệu đối chiếu bộ sửa chính tả (core/VietSpell.java <-> ios/Sources/VietSpell.swift): <thư-mục>/spell_cases.tsv.

Mỗi dòng là một dòng chữ của bộ nhận dạng (các từ ngăn bằng tab); dòng "=====" ngăn các trang (bộ sửa dùng các từ khác
trên cùng trang làm ngữ cảnh). Nội dung: câu tiếng Việt TỔNG HỢP (lấy từ các trang thử của make_word_pages.py /
make_test_images.py và vài câu hành chính chung chung) bị làm hỏng theo các kiểu lỗi hay gặp của bộ nhận dạng thật — mất /
nhầm dấu thanh, mất dấu mũ / trăng / râu, dấu chồng gộp thành một dấu, đ -> d, i -> l, l đầu từ -> I, m <-> n, ê -> ô,
ư -> r, ký tự rác trước chữ hoa, chữ hoa / thường lẫn lộn, chữ có dấu của ngôn ngữ khác, 0 / O / I / l lẫn trong số, dấu
tổ hợp tách rời, thừa / thiếu một chữ cái — cùng các "từ" rác (ký tự lạ, emoji, ký tự điều khiển, từ rất dài, rỗng).
DumpCore --word và algotest --dump-word sửa từng trang rồi ghi spell.txt; compare_core.py --word so hai file từng byte.
Kết quả sinh ra cố định theo hạt giống.

Sau các trang ngẫu nhiên là các trang CÓ ĐÁP ÁN (spell_expect.tsv: cùng số dòng với spell_cases.tsv, dòng "?" = không có
đáp án; kiểm bằng tests/tools/check_spell.py <thư-mục> <spell.txt>...):
 - trang giữ nguyên (KEEP, KEEP_TITLE): văn bản ĐÚNG có địa danh / họ tên / tên dân tộc / thương hiệu ngoài từ điển (Đắk Lắk,
   Bắc Kạn, Krông Pắc, Ia Grai, Pác Nặm, H'Hen Niê, Bru...), dòng không dấu, dòng tiếng nước ngoài — bộ sửa không được đổi
   chữ nào, kể cả khi viết hoa toàn bộ (bản 1.7 đầu tiên sửa "Đắk Lắk" thành "Đã Là", "Bắc Kạn" thành "Bắc An");
 - trang phải sửa (FIX): lỗi kiểu bộ nhận dạng thật mà quy tắc thận trọng với tên riêng không được làm mất.

Cách chạy: python3 tests/tools/make_spell_cases.py <thư-mục> [số-trang=60]
"""
import os
import random
import sys
import unicodedata

OUT = sys.argv[1] if len(sys.argv) > 1 else "out/word-junk"
PAGES = int(sys.argv[2]) if len(sys.argv) > 2 else 60

TEXT = """CÔNG TY TNHH MẪU
Số: 123/BB-2026
CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM
Độc lập - Tự do - Hạnh phúc
BIÊN BẢN BÀN GIAO THIẾT BỊ
Hôm nay, ngày 31 tháng 10 năm 2026, tại văn phòng công ty, hai bên tiến hành bàn giao các thiết bị dưới đây.
Bên nhận đã kiểm tra số lượng, chất lượng và đồng ý tiếp nhận.
STT Tên thiết bị Mã hiệu ĐVT Số lượng
Máy in laser
Màn hình 24 inch
Bàn phím
Chuột không dây
Ổ cứng 1TB
Bộ phát Wi-Fi
Máy chiếu
Loa hội nghị
Bộ lưu điện
Cáp mạng
Máy quét
Đèn bàn
BÊN GIAO BÊN NHẬN
CÔNG TY TNHH THIẾT BỊ MẪU
Số: 128/CV-TBM
Hà Nội, ngày 14 tháng 11 năm 2026
V/v kiểm kê thiết bị
Kính gửi: Ban Giám đốc Công ty
Thực hiện kế hoạch kiểm kê tài sản năm 2026 của Công ty, phòng Hành chính đã phối hợp với các bộ phận tiến hành rà soát toàn bộ thiết bị đang sử dụng tại văn phòng.
Kết quả cho thấy phần lớn thiết bị còn hoạt động tốt, một số máy in và bộ lưu điện đã hết thời hạn khấu hao cần được thay thế trong quý tới.
Để bảo đảm công việc không bị gián đoạn, phòng Hành chính đề nghị Ban Giám đốc xem xét phê duyệt danh mục thiết bị cần mua sắm bổ sung theo bảng kê dưới đây.
Phòng Hành chính xin cam đoan số liệu nêu trên là đúng với thực tế kiểm kê và chịu trách nhiệm về tính chính xác của báo cáo này.
Máy in laser khổ A4 Màn hình 24 inch Bộ lưu điện 1000VA Máy quét tài liệu Bộ phát Wi-Fi Tổng cộng
Nơi nhận: GIÁM ĐỐC (Ký, ghi rõ họ tên và đóng dấu) Như trên; Lưu: VT, HC.
Mẫu số 02/KK PHIẾU KIỂM KÊ TÀI SẢN CỐ ĐỊNH (Dùng cho các bộ phận thuộc khối văn phòng)
Bộ phận sử dụng: Người phụ trách: Thời điểm kiểm kê: Hình thức: Định kỳ Đột xuất Bàn giao
Tên tài sản Theo sổ sách Theo kiểm kê Ghi chú Số lượng Giá trị
Bàn làm việc gỗ Ghế xoay lưng lưới Hỏng 01 Tủ hồ sơ sắt 4 ngăn Máy tính để bàn Máy chiếu hội trường
Điều hòa 12000 BTU Bảo trì Máy hủy tài liệu Két sắt chống cháy
Giá trị tính bằng nghìn đồng. Phiếu lập thành 02 bản, mỗi bên giữ 01 bản.
NGƯỜI LẬP PHIẾU TRƯỞNG BỘ PHẬN KẾ TOÁN TRƯỞNG (Ký, họ tên)
QUY ĐỊNH VỀ QUẢN LÝ VÀ SỬ DỤNG THIẾT BỊ VĂN PHÒNG
(Ban hành kèm theo Quyết định số 45/QĐ-TBM ngày 02 tháng 01 năm 2026)
Điều 1. Phạm vi áp dụng
Quy định này áp dụng cho toàn bộ cán bộ, nhân viên đang làm việc tại trụ sở chính và các chi nhánh của Công ty.
Thiết bị văn phòng bao gồm máy tính, máy in, máy quét, máy chiếu, thiết bị mạng và các vật dụng đi kèm.
Điều 2. Trách nhiệm của người sử dụng
Giữ gìn, bảo quản thiết bị được giao; không tự ý tháo lắp, sửa chữa hoặc mang thiết bị ra khỏi cơ quan.
Báo ngay cho phòng Hành chính khi thiết bị hư hỏng, mất mát để lập biên bản và xử lý kịp thời.
Tắt nguồn thiết bị khi hết giờ làm việc nhằm tiết kiệm điện và phòng chống cháy nổ.
Điều 3. Kiểm kê định kỳ
Việc kiểm kê được thực hiện hai lần mỗi năm vào tháng 6 và tháng 12, kết quả được lập thành biên bản có chữ ký của người sử dụng và đại diện phòng Hành chính.
Mọi vướng mắc trong quá trình thực hiện đề nghị phản ánh về phòng Hành chính.
QUÁN CHÁO LÒNG MẪU ĐC: Số 12, đường Mẫu, phường Thử Nghiệm, TP. Mẫu ĐT: 0900.000.000
HÓA ĐƠN BÁN LẺ Tên khách hàng: Bàn 7 Địa chỉ:
Số TT Tên sản phẩm Đơn vị tính Số lượng Giá đơn vị Thành tiền
Lòng heo Thố 2 25.000 50.000 Mắt heo Cái 2 10.000 20.000 Đậu hũ chiên giòn Phần 2 40.000 80.000
Khăn lạnh Cái 2.000 Cháo huyết Tô 2 30.000 60.000 CỘNG: 210.000
Cộng thành tiền (viết bằng chữ): Ngày 24 tháng 8 năm 2026 NGƯỜI NHẬN HÀNG NGƯỜI LẬP PHIẾU
PHIẾU THÔNG TIN HỌC VIÊN
Thông tin cá nhân của học viên ghi theo giấy tờ tùy thân còn hiệu lực:
Họ và tên Ngày sinh Quê quán Trần Thị Bình 12/03/1990 Hà Nam
Tài khoản nhận học bổng (nếu có): Số tài khoản 0123 456 789 Ngân hàng Mẫu Chi nhánh Thành phố Mẫu
Học viên cam kết các thông tin kê khai ở trên là đúng sự thật.
GIẤY ĐỀ NGHỊ Kính gửi phòng Hành chính của công ty về việc cấp văn phòng phẩm.
Bộ phận Kế toán đề nghị cấp thêm giấy in khổ A4 và bút bi cho quý bốn.
Số lượng cụ thể xin xem bảng kê đính kèm theo giấy đề nghị này.
Đồng ý cấp đủ số lượng Chuyển kho xuất ngay trong tuần Lưu ý ghi sổ theo dõi Ký nhận đầy đủ khi lấy hàng
Người đề nghị
Biên bản kiểm kê tài sản số 12/BB ngày tháng năm về việc đề nghị thanh toán hợp đồng
Chuột quang Tổng cộng 1.250.000 đồng người lập biểu ký tên ghi rõ họ
Căn cứ vào tình hình thực tế, đơn vị đề xuất phương án sửa chữa và thay thế vật tư trong tháng tới.
Các phòng ban có trách nhiệm phối hợp thực hiện và báo cáo kết quả trước ngày 30 hằng tháng.
Hồ sơ gồm bản sao giấy chứng nhận, danh sách thành viên và biên bản họp của hội đồng.
Trường hợp có khó khăn, vướng mắc, các đơn vị phản ánh kịp thời để được hướng dẫn giải quyết.
Đơn giá đã bao gồm thuế giá trị gia tăng, chi phí vận chuyển và lắp đặt tại công trình.
Nhiệt độ làm việc cho phép từ 5 đến 40 độ, độ ẩm không quá 80 phần trăm.
Thời gian bảo hành mười hai tháng kể từ ngày nghiệm thu bàn giao đưa vào sử dụng.
Số liệu được tổng hợp từ báo cáo của các xí nghiệp, phân xưởng và tổ đội sản xuất."""

# Văn bản đúng: không được đổi chữ nào, ở dạng như dưới đây VÀ dạng viết hoa toàn bộ.
KEEP = """An Giang, Bà Rịa - Vũng Tàu, Bắc Giang, Bắc Kạn, Bạc Liêu, Bắc Ninh, Bến Tre, Bình Định, Bình Dương
Bình Phước, Bình Thuận, Cà Mau, Cần Thơ, Cao Bằng, Đà Nẵng, Đắk Lắk, Đắk Nông, Điện Biên, Đồng Nai
Đồng Tháp, Gia Lai, Hà Giang, Hà Nam, Hà Nội, Hà Tĩnh, Hải Dương, Hải Phòng, Hậu Giang, Hòa Bình
Hưng Yên, Khánh Hòa, Kiên Giang, Kon Tum, Lai Châu, Lâm Đồng, Lạng Sơn, Lào Cai, Long An, Nam Định
Nghệ An, Ninh Bình, Ninh Thuận, Phú Thọ, Phú Yên, Quảng Bình, Quảng Nam, Quảng Ngãi, Quảng Ninh
Quảng Trị, Sóc Trăng, Sơn La, Tây Ninh, Thái Bình, Thái Nguyên, Thanh Hóa, Thừa Thiên Huế, Tiền Giang
TP. Hồ Chí Minh, Trà Vinh, Tuyên Quang, Vĩnh Long, Vĩnh Phúc, Yên Bái
Buôn Ma Thuột, Buôn Hồ, Ea H'leo, Ea Súp, Krông Năng, Krông Búk, Buôn Đôn, Cư M'gar, Ea Kar, M'Đrắk
Krông Pắc, Krông Bông, Krông Ana, huyện Lắk, Cư Kuin, Gia Nghĩa, Cư Jút, Đắk Mil, Krông Nô, Đắk Song
Đắk R'lấp, Đắk Glong, Tuy Đức, Pleiku, An Khê, Ayun Pa, Chư Păh, Chư Prông, Chư Sê, Chư Pưh, Đắk Đoa
Đak Pơ, Đức Cơ, Ia Grai, Ia Pa, Kbang, Kông Chro, Krông Pa, Mang Yang, Phú Thiện, Đắk Glei, Đắk Hà
Đắk Tô, Ia H'Drai, Kon Plông, Kon Rẫy, Ngọc Hồi, Sa Thầy, Tu Mơ Rông, Đà Lạt, Bảo Lộc, Bảo Lâm
Cát Tiên, Di Linh, Đam Rông, Đạ Huoai, Đạ Tẻh, Đơn Dương, Đức Trọng, Lạc Dương, Lâm Hà
Ba Bể, Bạch Thông, Chợ Đồn, Chợ Mới, Na Rì, Ngân Sơn, Pác Nặm, Bảo Lạc, Hạ Lang, Hà Quảng, Hòa An
Nguyên Bình, Quảng Hòa, Thạch An, Trùng Khánh, Pác Bó, Bắc Mê, Bắc Quang, Đồng Văn, Hoàng Su Phì
Mèo Vạc, Quản Bạ, Quang Bình, Vị Xuyên, Xín Mần, Yên Minh, Lũng Cú, Bắc Hà, Bảo Thắng, Bảo Yên
Bát Xát, Mường Khương, Sa Pa, Si Ma Cai, Văn Bàn, Y Tý, Mường Tè, Nậm Nhùn, Phong Thổ, Sìn Hồ
Tam Đường, Tân Uyên, Than Uyên, Điện Biên Phủ, Mường Lay, Mường Ảng, Mường Chà, Mường Nhé, Nậm Pồ
Tủa Chùa, Tuần Giáo, Bắc Yên, Mai Sơn, Mộc Châu, Mường La, Phù Yên, Quỳnh Nhai, Sông Mã, Sốp Cộp
Thuận Châu, Vân Hồ, Yên Châu, Mù Cang Chải, Trạm Tấu, Văn Chấn, Nghĩa Lộ, Lục Yên, A Lưới, Nam Đông
Đakrông, Hướng Hóa, Khe Sanh, Lao Bảo, Tây Giang, Đông Giang, Nam Giang, Phước Sơn, Nam Trà My
Bắc Trà My, Hiệp Đức, Tiên Phước, Ba Tơ, Lý Sơn, Sơn Tây, Trà Bồng, Minh Long, Ô Môn, Gò Quao
Tri Tôn, Tịnh Biên, U Minh, Thới Lai, Cờ Đỏ, Vị Thanh, Ngã Bảy, Mỹ Tho, Gò Công, Cai Lậy, Sa Đéc
Hồng Ngự, Châu Đốc, Tân Châu, Rạch Giá, Hà Tiên, Phú Quốc, Trà Cú, Cầu Kè, Mỏ Cày, Giồng Trôm
Thủ Thừa, Bến Lức, Củ Chi, Hóc Môn, Nhà Bè, Cần Giờ, Dĩ An, Thuận An, Bàu Bàng, Lộc Ninh, Bù Đăng
Bù Đốp, Bù Gia Mập, Hớn Quản, Chơn Thành, Xuyên Mộc, Côn Đảo, Phan Thiết, Phan Rang - Tháp Chàm
Cam Ranh, Nha Trang, Tuy Hòa, Quy Nhơn, Hội An, Tam Kỳ, Plei Kần, Măng Đen, Yok Đôn, Sêrêpôk
dân tộc Kinh, Tày, Thái, Mường, Khmer, Hoa, Nùng, H'Mông, Dao, Gia Rai, Ê Đê, Ba Na, Xơ Đăng
Sán Chay, Cơ Ho, Chăm, Sán Dìu, Hrê, Ra Glai, M'Nông, X'Tiêng, Bru - Vân Kiều, Thổ, Khơ Mú, Cơ Tu
Giẻ Triêng, Tà Ôi, Mạ, Co, Chơ Ro, Xinh Mun, Hà Nhì, Chu Ru, Lào, Kháng, La Chí, Phù Lá
La Hủ, La Ha, Pà Thẻn, Chứt, Lự, Lô Lô, Mảng, Cờ Lao, Bố Y, Cống, Ngái, Si La, Pu Péo, Rơ Măm, Brâu, Ơ Đu
Y Moan Ênuôl, H'Hen Niê, Y Ngông Niê Kdăm, Ksor Phước, Rơ Châm Phiang, Siu Black, Rmah H'Bia
Nay Y Blung, Puih Glơi, Kpă Tuyên, Rah Lan Chung, Y Thanh Hà Niê Kđăm, A Lềnh, A Pớt, Hồ Văn Thật
Hồ Thị Lệ, Lò Văn Pâng, Quàng Văn Hương, Cầm Thị Mẫn, Vàng A Sử, Giàng A Phớn
Thào A Dế, Mùa A Sơn, Lầu Thị Mại, Hạng A Tủa, Lý Thị Mẩy, Tẩn Tả Mẩy, Chảo Láo Tả, Phàn Phù Khuôn
Bàn Văn Sèng, Triệu Mùi Nái, Đặng Thị Phìn, Lương Thị Xuyến, Nông Thị Bích, Hoàng Văn Thụ
Ma Văn Kháng, Lâm Sa Rương, Thạch Thị Sa Mươl, Sơn Ngọc Minh, Danh Út, Kim Ngọc Thái, Châu Thị Xương
Nguyễn Văn An, Trần Thị Bích Ngọc, Lê Quang Huy, Phạm Minh Châu, Đỗ Thị Thu Hà, Vũ Đức Thắng
Hoàng Anh Tuấn, Đặng Ngọc Khánh, Bùi Xuân Phúc, Hồ Thị Kim Thoa, Ngô Thanh Vân, Dương Quốc Bảo
Lý Hải Yến, Phan Thị Mỹ Linh, Trịnh Công Sơn, Đinh Tiến Dũng, Lương Thế Vinh, Mai Phương Thúy
Tô Hoài Nam, Đoàn Thị Điểm, Huỳnh Tấn Phát, Võ Nguyên Giáp, Cao Bá Quát, Tạ Quang Bửu, Quách Tuấn Du
Thái Thị Liên, Châu Ngọc Ánh, Khúc Thừa Dụ, La Văn Cầu, Nghiêm Xuân Yêm, Doãn Mẫn, Kiều Oanh
Âu Dương Lân, Tôn Thất Tùng, Giáp Văn Cương, Khổng Tú Quỳnh, Lục Vân Tiên, Mạc Đĩnh Chi
Ông Ích Khiêm, Phùng Khắc Khoan, Thân Nhân Trung, Từ Hoàng Thông, Ưng Hoàng Phúc, Viên Chiếu
Samsung, Toyota, Honda, Vinamilk, Viettel, Vietcombank, Techcombank, Agribank, Sacombank, Petrolimex
Vingroup, VinFast, Masan, Hòa Phát, Thế Giới Di Động, FPT, Microsoft, Google, Facebook, Apple, iPhone
iPad, MacBook, Windows, Excel, PowerPoint, Zalo, Shopee, Lazada, Grab, Coca-Cola, Pepsi, Nestlé
Unilever, Panasonic, Daikin, Mitsubishi, Hyundai, Kia, Mazda, Ford, Mercedes, BMW, Audi, Lexus, Yamaha
Suzuki, Piaggio, Bosch, Makita, Hilti, Schneider, Siemens, ABB, Cadivi, Rạng Đông, Điện Quang, Sino
Kangaroo, Sunhouse, Tân Á Đại Thành, Sơn Hà, Tiền Phong, Bình Minh, Hoa Sen, Việt Nhật, Pomina
Dulux, Jotun, Nippon, Kova, Mykolor, Viglacera, Prime, Đồng Tâm, Inax, Toto, Caesar, American Standard
Lào, Campuchia, Thái Lan, Trung Quốc, Nhật Bản, Hàn Quốc, Singapore, Malaysia, Indonesia, Philippines
Myanmar, Brunei, Ấn Độ, Pakistan, Iran, Iraq, Israel, Ả Rập Xê Út, Thổ Nhĩ Kỳ, Nga, Ukraina, Ba Lan
Đức, Pháp, Anh, Ý, Tây Ban Nha, Bồ Đào Nha, Hà Lan, Bỉ, Thụy Sĩ, Thụy Điển, Na Uy, Đan Mạch
Phần Lan, Áo, Séc, Hungary, Hy Lạp, Mỹ, Canada, Mexico, Cuba, Brazil, Argentina, Chile, Peru, Úc
New Zealand, Ai Cập, Nam Phi, Nigeria, Kenya, Ian Fleming, Ion âm, Kim Dung, Lim, Müller, Zürich, São Paulo
UBND TỈNH ĐẮK LẮK
ỦY BAN NHÂN DÂN HUYỆN KRÔNG PẮC
SỞ GIÁO DỤC VÀ ĐÀO TẠO ĐẮK NÔNG
CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
Độc lập - Tự do - Hạnh phúc
Buôn Ma Thuột, ngày 15 tháng 11 năm 2026
Kính gửi: Ủy ban nhân dân xã Ia Kha, huyện Ia Grai, tỉnh Gia Lai
Ông Y Moan Ênuôl, sinh năm 1957, dân tộc Ê Đê, thường trú tại buôn Ako Dhông
Bà H'Hen Niê, quê quán huyện Cư M'gar, tỉnh Đắk Lắk
Nơi cấp: Công an tỉnh Bắc Kạn
Hộ khẩu thường trú: thôn Nà Phặc, xã Pác Nặm
Quê quán: xã Tả Van, thị xã Sa Pa, tỉnh Lào Cai
Đề nghị UBND huyện Chư Păh xem xét, giải quyết
Tuyến đường Hồ Chí Minh đoạn qua Đắk Nông dài 120 km
Sông Krông Ana, sông Krông Nô hợp lưu thành sông Sêrêpôk
Vườn quốc gia Yok Đôn, Chư Yang Sin, Kon Ka Kinh, Bidoup - Núi Bà
Thác Dray Nur, thác Dray Sáp, hồ Lắk, hồ Ea Kao, hồ T'Nưng
Cà phê Buôn Ma Thuột, hồ tiêu Chư Sê, sâm Ngọc Linh, mắc ca Tuy Đức
ông Lềnh, bà Nặm, anh Phìn, chị Mẩy, cô Sính, xã Pắc, huyện Lắk, sông Ia, thôn Kạn
tỉnh Bắc Kạn và tỉnh Đắk Lắk
người Bru - Vân Kiều ở huyện Hướng Hóa và huyện Đakrông
xe ôtô chở xi măng, ống thép và sơn chống gỉ về kho của công ty
Họ và tên: Nguyễn Văn An
Địa chỉ: 25 Lý Thường Kiệt, phường Trần Hưng Đạo, quận Hoàn Kiếm, Hà Nội
TP.HCM, Tp. Hồ Chí Minh, UBND, HĐND, CMND, CCCD, MST: 0312345678
Mã hàng: MH-003, B17, TT05/2024, QĐ-BTC, KH-TC, HĐKT, P2-VT
Số tiền: 1.250.000 đ, 25.000đ, 3,5 kg, 12 km, 45 m2, 220V, 50Hz
Email: lienhe@congty.vn, website www.congty.com.vn, hotline 1900 1234
Máy in laser, màn hình 24 inch, Wi-Fi, USB, Samsung, iPhone, Windows, Excel
Invoice No. 001234, Date: 12/11/2026, Total amount, Signature
CÔNG TY TNHH MTV THƯƠNG MẠI DỊCH VỤ ABC
ngoằn ngoèo khúc khuỷu nguệch ngoạc quýnh quáng
Đơn giá ĐVT SL TT STT Thành tiền VAT 10% CK
Ho va ten: Tran Van An
Dia chi: 25 Ly Thuong Kiet, phuong Tran Hung Dao, quan Hoan Kiem, Ha Noi
CONG TY TNHH THUONG MAI DICH VU ABC
NGUYEN VAN A CHUYEN TIEN
Noi dung: thanh toan tien hang thang 11
Xin chao, toi la Nguyen Thi Hoa
So tien: 1.250.000 VND
Ngan hang TMCP Ngoai thuong Viet Nam
Full name: TRAN THI BICH NGOC
Kinh gui: Ban Giam doc
Please send them to the head office before the end of this month
Họ và tên: Tran Van An - Quốc tịch: Viet Nam"""

# Chỉ kiểm ở dạng viết thường / viết hoa chữ đầu: viết hoa toàn bộ thì tên riêng khác một từ hay gặp đúng một dấu không
# phân biệt được với chữ đọc sai dấu ("GIÁY" ~ "GIẤY", "MỶ" ~ "MỸ") — hạn chế đã biết của bộ sửa.
KEEP_TITLE = """dân tộc Tày, Nùng, Giáy, Giẻ Triêng và Bố Y ở vùng cao
Giáy, Giẻ Triêng, Tà Ôi, Mạ, Co, Chơ Ro
Vàng A Sử, Giàng A Phớn, Sùng Thị Mỷ"""

# Trang đi CẢ TRANG (bộ nhớ đệm của trang dùng chung): tên riêng có trong từ điển nằm cùng trang với một từ hay gặp khác nó
# đúng một dấu, lặp lại nhiều lần — họ "Giàng" trong danh sách của tỉnh "Hà Giang". Tên đệm là một chữ hoa đứng riêng ("A",
# "Y") nên phép kiểm "đứng cạnh từ viết hoa chữ đầu khác" không thấy; bản trước đổi "Giàng A Páo" thành "Giang A Páo" (các
# dòng KEEP ở trên chia 12 dòng một trang nên họ này không bao giờ đứng cùng trang với "Giang").
KEEP_PAGES = ["""DANH SÁCH HỘ NGHÈO XÃ LŨNG CÚ, HUYỆN ĐỒNG VĂN, TỈNH HÀ GIANG
1. Giàng A Páo, thôn Lô Lô Chải, tỉnh Hà Giang
2. Giàng Mí Sính, thôn Séo Lủng, tỉnh Hà Giang
3. Ông Giàng Seo Phử, thôn Thèn Pả, tỉnh Hà Giang
4. Vàng Thị Mỷ, thôn Tả Giao Khâu, tỉnh Hà Giang
5. Bà Giàng Thị Dính nhận hỗ trợ của Ủy ban nhân dân tỉnh Hà Giang
6. Em Giàng A Lử, học sinh Trường Phổ thông dân tộc nội trú tỉnh Hà Giang""",
              # từ láy / từ ghép có trong từ điển mà cả hai âm tiết đều hiếm: bản trước đổi cả hai ("bu bấm", "lầm chấm", "món
              # mềm", "cá trăm") vì phương án mới của âm tiết này xoá ngữ cảnh giữ nguyên của âm tiết kia
              """Em bé bụ bẫm, kháu khỉnh, lẫm chẫm tập đi, bi bô tập nói, cười khanh khách.
Bà cụ móm mém nhai trầu, ông cụ khề khà bên ấm trà, lũ trẻ ríu rít ngoài sân.
Thực đơn hôm nay có cá trắm đen kho riềng, cá diếc om dưa, cá chạch nướng.
Chị Xuân bán cá chép, cá rô, cá trắm, cá mè, giảm giá mười phần trăm.""",
              # âm tiết bên cạnh đã thuộc từ ghép khác ("tài sản", "văn bản", "hiện tại", "xác thực", "công cụ", "đại diện") thì
              # không làm chứng cho từ ghép chồng lên nó: bản trước đổi thành "nhân tài", "nhân văn", "thể hiện", "thể xác",
              # "thành công", "phóng đại"
              """Lập danh mục, dán nhãn tài sản của phòng Hành chính
Sửa nhãn văn bản rồi lưu lại
Kiểm tra nội dung thẻ hiện tại của nhân viên
Thẻ xác thực do ngân hàng cấp
Một số thanh công cụ nằm ở cạnh trên màn hình
Chọn phông đại diện cho văn bản tiếng Việt""",
              # từ ghép bị ngắt qua chỗ xuống dòng: chữ ở mép dòng kế bên giữ chữ đọc được ("tài / sản", "cá / trắm")
              """Phòng Hành chính lập danh mục, dán nhãn tài
sản, rồi ghi vào sổ theo dõi của đơn vị
Thực đơn hôm nay có gà luộc và lẩu cá
trắm, giảm giá mười phần trăm cho khách quen""",
              # từ nước ngoài không dấu, viết thường, trong văn bản có dấu: bản trước đổi thành "bịt", "chất", "cắt", "tốp", "sụp"
              """Máy tính chạy hệ điều hành 64 bit, bộ nhớ 16 GB
Hỗ trợ khách hàng qua chat, email và điện thoại
Lệnh cat in nội dung tập tin ra màn hình
Sản phẩm nằm trong top mười hàng bán chạy của cửa hàng
Gõ sup để viết chỉ số trên, sub để viết chỉ số dưới"""]

# Lỗi kiểu bộ nhận dạng thật (ML Kit trên máy ảo CI) -> chữ đúng: quy tắc thận trọng với tên riêng không được làm mất.
FIX = [
    ("Hà Nộl, ngày 14 tháng 11 năm 2026", "Hà Nội, ngày 14 tháng 11 năm 2026"),
    ("Độc lập - Tự do - Hạnth phúc", "Độc lập - Tự do - Hạnh phúc"),
    ("Bàn phímn", "Bàn phím"),
    ("số lượng, chấ lượng và đồng ý tiếp nhận", "số lượng, chất lượng và đồng ý tiếp nhận"),
    ("Sõ lượng", "Số lượng"),
    ("Thầnh tiền", "Thành tiền"),
    ("Vỏ thép sƠn tĩnh điện", "Vỏ thép sơn tĩnh điện"),
    ("đang Iàm việc tại trụ sở chính", "đang làm việc tại trụ sở chính"),
    ("Kímh gửi: Ban Giám đốc Công ty", "Kính gửi: Ban Giám đốc Công ty"),
    ("các thlết bị dưới đây", "các thiết bị dưới đây"),
    ("phần Iớn thiết bị còn hoạt động tốt", "phần lớn thiết bị còn hoạt động tốt"),
    ("Khong có gì quý hơn độc lập tự do", "Không có gì quý hơn độc lập tự do"),
    ("Cac bộ phận có liên quan thực hiện", "Các bộ phận có liên quan thực hiện"),
    ("bổ sung them muc lục của tài liệu", "bổ sung thêm mục lục của tài liệu"),
    ("bảo đảm chat lượng công trình", "bảo đảm chất lượng công trình"),
    ("Tön thiết bị", "Tên thiết bị"),
    ("cÔNG TY TNHH MÃU", "CÔNG TY TNHH MẪU"),
    ("BIÊN BẢN BÀN GIAo THIẾT BỊ", "BIÊN BẢN BÀN GIAO THIẾT BỊ"),
    ("Bộ lru điện", "Bộ lưu điện"),
    ("kiốm tra số luợng, chãt lượng", "kiểm tra số lượng, chất lượng"),
    ("Cháo huyết sCháo lòng he0 Mắt heo", "Cháo huyết Cháo lòng heo Mắt heo"),
    ("đđược cấp tạii văn phòng", "được cấp tại văn phòng"),
    ("Ngày 2O tháng I1 năm 2O26", "Ngày 20 tháng 11 năm 2026"),
]

TONES = "̣̀́̉̃"
JUNK = ["|", "_", "l", "I", "1", "—", "||", "¦", "'", ".,", "(", "[]", "😀", "👨‍👩‍👧", "中文字", "​", "﻿", "a\u0000b",
        "\u0001", "<&>\"'", "W" * 40, "i" * 120, "Ω≈ç√", "ﬁ", "№5", "x²", "𝔘𝔫𝔦", "Ǻǻ", "ḁḀ", "…", "•", "‰", "0", "00",
        "1.250.000", "́", "̣́", "á́", "ê̂", "đ̛", "ꞌ", "Ŀ", "ŉ", "ǅ", "ΑΒΓ", "Ѐ",
        "ĐĐĐĐĐĐĐĐĐĐĐĐ", "nghiêngg", "aaaaaaaaaaa", "Ỵ", "ỵ", "\r", "x\ry", "­", "Ð", "ð", "ı", "İ", "ǰ", "ﬀ",
        "Ⅻ", "①", "ǈ", "ᵃ", "ä̈", "q", "qu", "gi", "ngh", "gì", "Qu", "QUỐC", "quốc", "gìn", "giữa", "khuya",
        "thuở", "hoà", "hòa", "HOÀ", "thuỷ", "THỦY", "khoẻ", "khỏe", "Ngoài", "uỷ", "ủy", "oà", "òa", "ạ"]
FOREIGN = {"ô": "ö", "ê": "ë", "â": "å", "ă": "ā", "ơ": "ő", "ư": "ü", "Ô": "Ö", "Ê": "Ë", "Â": "Å", "Ă": "Ā", "Ơ": "Ő",
           "Ư": "Ü", "ố": "ő", "ổ": "ö", "ã": "å", "ằ": "ā", "i": "į", "e": "ė", "a": "ä", "u": "û"}


def decompose(ch):
    d = unicodedata.normalize("NFD", ch)
    return d[0], [c for c in d[1:]]


def compose(base, marks):
    return unicodedata.normalize("NFC", base + "".join(marks))


def corrupt(w, rng):
    """Một lỗi kiểu bộ nhận dạng trên từ w (có thể không đổi)."""
    if not w:
        return w
    k = rng.randrange(22)
    chars = list(w)
    vowels = [i for i, c in enumerate(chars) if decompose(c)[0].lower() in "aeiouy"]
    marked = [i for i in vowels if decompose(chars[i])[1]]
    if k == 0 and marked:                      # mất dấu thanh
        i = rng.choice(marked)
        b, ms = decompose(chars[i])
        chars[i] = compose(b, [m for m in ms if m not in TONES])
    elif k == 1 and marked:                    # mất dấu mũ / trăng / râu
        i = rng.choice(marked)
        b, ms = decompose(chars[i])
        chars[i] = compose(b, [m for m in ms if m in TONES])
    elif k == 2 and marked:                    # dấu chồng gộp thành một dấu thanh khác
        i = rng.choice(marked)
        b, ms = decompose(chars[i])
        chars[i] = compose(b, [rng.choice(TONES[:4])])
    elif k == 3 and marked:                    # đổi dấu thanh
        i = rng.choice(marked)
        b, ms = decompose(chars[i])
        chars[i] = compose(b, [m for m in ms if m not in TONES] + [rng.choice(TONES)])
    elif k == 4 and ("đ" in w or "Đ" in w):    # đ -> d
        chars = list(w.replace("đ", "d").replace("Đ", "D"))
    elif k == 5 and "i" in w[1:]:              # i -> l
        i = w.index("i", 1)
        chars[i] = "l"
    elif k == 6 and w[0] == "l" and len(w) > 1:  # l đầu từ -> I
        chars[0] = "I"
    elif k == 7 and ("m" in w or "n" in w):    # m <-> n
        i = max(w.rfind("m"), w.rfind("n"))
        chars[i] = "n" if chars[i] == "m" else "m"
    elif k == 8 and "iê" in unicodedata.normalize("NFD", w).replace("̂", "ê").lower():
        chars = list(unicodedata.normalize("NFC", unicodedata.normalize("NFD", w).replace("ê", "ô", 1)))
    elif k == 9 and "ư" in w:                  # ư -> r
        chars = list(w.replace("ư", "r", 1))
    elif k == 10 and w[0].isupper() and len(w) > 2:  # ký tự rác trước chữ hoa
        chars = [rng.choice(["i", "l", "į", "s", "ı"])] + chars
    elif k == 11 and w.isupper() and len(w) > 2:     # chữ đầu viết thường trong từ viết hoa
        chars[0] = chars[0].lower()
    elif k == 12:                              # chữ có dấu của ngôn ngữ khác
        cand = [i for i, c in enumerate(chars) if c in FOREIGN]
        if cand:
            i = rng.choice(cand)
            chars[i] = FOREIGN[chars[i]]
    elif k == 13 and "o" in w:                 # 0 thay chữ o
        chars[w.index("o")] = "0"
    elif k == 14 and any(c.isdigit() for c in w):   # I / l / O lẫn trong số
        cand = [i for i, c in enumerate(chars) if c in "10"]
        if cand:
            i = rng.choice(cand)
            chars[i] = rng.choice(["I", "l"]) if chars[i] == "1" else "O"
    elif k == 15:                              # dấu tổ hợp tách rời
        return unicodedata.normalize("NFD", w)
    elif k == 16 and len(w) > 2:               # thiếu một chữ cái
        del chars[rng.randrange(len(chars))]
    elif k == 17 and len(w) > 1:               # thừa một chữ cái
        i = rng.randrange(len(chars))
        chars.insert(i, chars[i])
    elif k == 18:                              # viết hoa / thường cả từ
        return w.upper() if rng.random() < 0.5 else w.lower()
    elif k == 19 and marked:                   # thêm dấu thanh vào chữ i
        if "i" in w:
            chars[w.index("i")] = "í"
    return "".join(chars)


def main():
    rng = random.Random(20261115)
    lines = [ln.split(" ") for ln in TEXT.split("\n") if ln.strip()]
    out = []
    for p in range(PAGES):
        rate = [0.0, 0.05, 0.15, 0.3, 0.5][p % 5]
        page = rng.sample(lines, min(len(lines), rng.randint(6, 24)))
        # bảng có hàng lặp lại: chép lại vài dòng (bộ nhớ đệm của trang)
        if p % 3 == 0:
            page += [rng.choice(page) for _ in range(rng.randint(2, 8))]
        for ln in page:
            ws = []
            for w in ln:
                if rng.random() < rate:
                    w = corrupt(w, rng)
                if rng.random() < 0.01:
                    w = rng.choice(JUNK)
                ws.append(w.replace("\t", " ").replace("\n", " "))
            out.append("\t".join(ws))
        if p % 10 == 9:
            # dòng rác: ký tự lạ, từ rỗng, từ rất dài, mã Unicode ngẫu nhiên (bỏ nửa cặp thay thế)
            for _ in range(4):
                ws = []
                for _ in range(rng.randint(0, 12)):
                    r = rng.random()
                    if r < 0.4:
                        ws.append(rng.choice(JUNK))
                    elif r < 0.7:
                        s = ""
                        for _ in range(rng.randint(0, 14)):
                            cp = rng.choice([rng.randint(0x20, 0x24F), rng.randint(0x300, 0x36F), rng.randint(0x1E00, 0x1EFF),
                                             rng.randint(0x2000, 0x2BFF), rng.randint(0x1F300, 0x1F6FF)])
                            s += chr(cp)
                        ws.append(s.replace("\t", " ").replace("\n", " "))
                    else:
                        ws.append(corrupt(rng.choice(rng.choice(lines)), rng))
                out.append("\t".join(ws))
        out.append("=====")
    # trang có đáp án: giữ nguyên (12 dòng một trang, rồi cùng các trang viết hoa toàn bộ), giữ nguyên chỉ ở dạng thường,
    # phải sửa (mỗi dòng một trang: không mượn ngữ cảnh của dòng khác)
    expect = [x if x == "=====" else "?" for x in out]
    keep = [ln for ln in KEEP.split("\n") if ln.strip()]
    n_keep = n_fix = 0
    for form in (lambda x: x, lambda x: x.upper()):
        for i in range(0, len(keep), 12):
            for ln in keep[i:i + 12]:
                out.append("\t".join(form(ln).split(" ")))
                expect.append(out[-1])
                n_keep += 1
            out.append("=====")
            expect.append("=====")
    for ln in KEEP_TITLE.split("\n"):
        out.append("\t".join(ln.split(" ")))
        expect.append(out[-1])
        n_keep += 1
    out.append("=====")
    expect.append("=====")
    for page in KEEP_PAGES:
        for ln in page.split("\n"):
            out.append("\t".join(ln.split(" ")))
            expect.append(out[-1])
            n_keep += 1
        out.append("=====")
        expect.append("=====")
    for bad, good in FIX:
        out += ["\t".join(bad.split(" ")), "====="]
        expect += ["\t".join(good.split(" ")), "====="]
        n_fix += 1
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "spell_cases.tsv"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(out) + "\n")
    with open(os.path.join(OUT, "spell_expect.tsv"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(expect) + "\n")
    print("đã ghi %d dòng (%d trang ngẫu nhiên, %d dòng giữ nguyên, %d dòng phải sửa) vào %s/spell_cases.tsv + spell_expect.tsv" % (
        sum(1 for x in out if x != "====="), PAGES, n_keep, n_fix, OUT))


if __name__ == "__main__":
    main()
