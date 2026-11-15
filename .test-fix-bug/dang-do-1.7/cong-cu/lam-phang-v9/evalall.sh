#!/bin/bash
# evalall.sh <thư-mục-lớp> <nhãn> [bộ...] : chạy EvalFlatten / EvalAdv trên các bộ dữ liệu có sẵn, ghi bảng tóm tắt res/<nhãn>.txt
S=/tmp/claude-0/-home-user-quet-tl/1d9535b5-7c27-5db3-b0ae-0abbdb9e5132/scratchpad
W=$S/wflat
C=$W/$1; TAG=$2; shift 2
SETS=${*:-wavy-in cases-1000 cases-1400 cases-2000 hunt-1000 hunt-1400 hunt-2000 faint-1000 faint-1400 faint-2000 faint-2400 adv-1000 adv-1400 adv-2000}
J="java -Djava.awt.headless=true -Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -cp $C"
mkdir -p $W/res/$TAG
one(){ # one <bộ>
  local d=$1
  [ -d $W/$d ] || return
  case $d in
    faint-*|adv-*) $J EvalAdv $W/$d 2>&1 | grep -v "^Picked" | sed "s#^#$d/#" > $W/res/$TAG/$d.txt ;;
  esac
  $J EvalFlatten $W/$d 2>&1 | grep -v "^Picked\|^PASS" | grep -a "FAIL\|nền bẩn\|đường kẻ bảng liền\|Tổng\|^wv_\|dòng kẻ in sẵn" | sed 's/^            //' \
    | awk -v d=$d '/^wv_/{n=$1; s=$0; sub(/^[^|]*\|/,"",s); sub(/^ *[^ ]+ +[0-9]+ ms */,"",$0); printf "%s/%s |%s\n", d, n, s; next}{print "    " $0}' > $W/res/$TAG/$d.flat.txt
}
i=0
for d in $SETS; do
  one $d &
  i=$((i+1)); if [ $((i % 2)) = 0 ]; then wait; fi
done
wait
cat $W/res/$TAG/*.txt > $W/res/$TAG.txt
grep -h "Tổng thời gian" $W/res/$TAG/*.flat.txt | sed 's/^ *//' | paste -sd' ' | sed 's/Tổng thời gian [0-9]* ms. //g'
for f in $W/res/$TAG/*.flat.txt; do echo "$(basename $f .flat.txt): $(grep -c FAIL $f) FAIL, $(grep -o '[0-9]*/[0-9]* kiểm tra đạt' $f)"; done
