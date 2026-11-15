#!/bin/bash
# build.sh [thư-mục-lớp, mặc định cls] : biên dịch lõi (worktree) + công cụ desktop + công cụ gỡ rối
S=/tmp/claude-0/-home-user-quet-tl/1d9535b5-7c27-5db3-b0ae-0abbdb9e5132/scratchpad
R=$S/wt-flatten; W=$S/wflat
C=$W/${1:-cls}
rm -rf $C; mkdir -p $C
cd $R
javac -encoding UTF-8 -d $C android/app/src/main/java/vn/quettailieu/scanner/core/*.java android/tools/desktop/*.java 2>&1 | grep -v '^Picked up\|^Note:'
javac -encoding UTF-8 -cp $C -d $C .test-fix-bug/dang-do-1.7/cong-cu/java/KeepCmp.java .test-fix-bug/dang-do-1.7/cong-cu/java/Run.java .test-fix-bug/dang-do-1.7/cong-cu/java/core/*.java $W/dbg-src/core/*.java $W/dbg-src/top/*.java 2>&1 | grep -v '^Picked up\|^Note:'
[ -f $C/RegViz.class ] && echo "build ok" || echo "build LỖI"
