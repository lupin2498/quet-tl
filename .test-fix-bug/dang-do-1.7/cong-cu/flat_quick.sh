#!/bin/bash
# flat_quick.sh <thư-mục-lớp> <thư-mục-dữ-liệu-có-sẵn (w2)> : chạy EvalFlatten trên wavy + cases 1000/1400/2000 + in các số đo
C=$1; W=$2
J="java -Djava.awt.headless=true -Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -cp $C"
for d in wavy-in cases-1000 cases-1400 cases-2000; do
  echo "== $d"; $J EvalFlatten $W/$d 2>&1 | grep -v "Picked\|^PASS" | grep -a "FAIL\|nền bẩn\|đường kẻ bảng liền\|Tổng\|^wv_" | sed 's/^            //' | awk '/^wv_/{n=$1; s=$0; sub(/^[^|]*\|/,"",s); printf "%s |%s\n", n, s; next}{print "    " $0}'
done
