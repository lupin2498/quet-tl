package vn.quettailieu.scanner.web.build;

import org.teavm.backend.javascript.spi.Injector;
import org.teavm.backend.javascript.spi.InjectorContext;
import org.teavm.model.BasicBlock;
import org.teavm.model.ClassHolder;
import org.teavm.model.ClassHolderTransformer;
import org.teavm.model.ClassHolderTransformerContext;
import org.teavm.model.Instruction;
import org.teavm.model.MethodHolder;
import org.teavm.model.MethodReference;
import org.teavm.model.Program;
import org.teavm.model.ValueType;
import org.teavm.model.Variable;
import org.teavm.model.instructions.BinaryInstruction;
import org.teavm.model.instructions.CastNumberInstruction;
import org.teavm.model.instructions.InvocationType;
import org.teavm.model.instructions.InvokeInstruction;
import org.teavm.model.instructions.NumericOperandType;
import org.teavm.vm.spi.TeaVMHost;
import org.teavm.vm.spi.TeaVMPlugin;

/**
 * Phần bổ trợ cho TeaVM, chỉ chạy lúc biên dịch lõi sang JavaScript (không có trong ứng dụng).
 *
 * TeaVM dịch phép tính `float` của Java thành phép tính số của JavaScript (độ chính xác kép) mà không làm tròn về độ chính
 * xác đơn sau từng phép, nên kết quả lệch dần so với JVM / Android: ở các bước lặp (gradient liên hợp của "Làm phẳng") và
 * các phép so ngưỡng, sai khác cỡ 1e-8 đủ để đổi nhánh — ảnh ra khác bản Android ở vài ca biên. Phần bổ trợ này chèn
 * `Math.fround(...)` sau MỌI phép cộng / trừ / nhân / chia / lấy dư kiểu float và mọi phép ép kiểu sang float trong mã của
 * ứng dụng (gói vn.quettailieu.scanner): làm tròn kết quả phép tính độ chính xác kép về float cho đúng giá trị IEEE 754 độ
 * chính xác đơn, nên bản web cho ra đúng kết quả của bản Java. Trình duyệt biên dịch `Math.fround` thành phép tính float
 * thật, không chậm đi.
 */
public final class FloatPlugin implements TeaVMPlugin {
    static final String PACKAGE = "vn.quettailieu.scanner.";
    static final String HELPER = "vn.quettailieu.scanner.web.F32";
    static final MethodReference FROUND = new MethodReference(HELPER, "round", ValueType.FLOAT, ValueType.FLOAT);

    @Override
    public void install(TeaVMHost host) {
        host.add(new Transformer());
    }

    static final class Transformer implements ClassHolderTransformer {
        @Override
        public void transformClass(ClassHolder cls, ClassHolderTransformerContext context) {
            String name = cls.getName();
            if (!name.startsWith(PACKAGE) || name.equals(HELPER)) return;
            for (MethodHolder method : cls.getMethods()) {
                Program program = method.getProgram();
                if (program != null) transform(program);
            }
        }

        private static void transform(Program program) {
            for (int b = 0; b < program.basicBlockCount(); b++) {
                BasicBlock block = program.basicBlockAt(b);
                for (Instruction insn = block.getFirstInstruction(); insn != null; insn = insn.getNext()) {
                    if (insn instanceof BinaryInstruction) {
                        BinaryInstruction bin = (BinaryInstruction) insn;
                        if (bin.getOperandType() != NumericOperandType.FLOAT) continue;
                        switch (bin.getOperation()) {
                            case ADD:
                            case SUBTRACT:
                            case MULTIPLY:
                            case DIVIDE:
                            case MODULO:
                                break;
                            default:
                                continue;
                        }
                        Variable recv = bin.getReceiver();
                        if (recv == null) continue;
                        Variable tmp = program.createVariable();
                        bin.setReceiver(tmp);
                        insn = round(insn, tmp, recv);
                    } else if (insn instanceof CastNumberInstruction) {
                        CastNumberInstruction cast = (CastNumberInstruction) insn;
                        if (cast.getTargetType() != NumericOperandType.FLOAT || cast.getSourceType() == NumericOperandType.FLOAT) continue;
                        Variable recv = cast.getReceiver();
                        if (recv == null) continue;
                        Variable tmp = program.createVariable();
                        cast.setReceiver(tmp);
                        insn = round(insn, tmp, recv);
                    }
                }
            }
        }

        /** Chèn `recv = F32.round(tmp)` ngay sau insn; trả về lệnh vừa chèn (vòng lặp đi tiếp từ sau nó). */
        private static Instruction round(Instruction insn, Variable tmp, Variable recv) {
            InvokeInstruction call = new InvokeInstruction();
            call.setType(InvocationType.SPECIAL);
            call.setMethod(FROUND);
            call.setArguments(tmp);
            call.setReceiver(recv);
            call.setLocation(insn.getLocation());
            insn.insertNext(call);
            return call;
        }
    }

    /** Sinh mã cho F32.round: `Math.fround(x)` ngay tại chỗ gọi. */
    public static final class Fround implements Injector {
        @Override
        public void generate(InjectorContext context, MethodReference methodRef) {
            context.getWriter().append("Math.fround(");
            context.writeExpr(context.getArgument(0));
            context.getWriter().append(")");
        }
    }
}
