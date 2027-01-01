import {
    DOCTOR_ARGS,
    processDoctorEnvironment,
    runDoctorCommand,
} from "@lousy-agents/agentic-doctor";
import { toTerminalSafeError } from "@lousy-agents/core/entities/terminal-escape.js";
import { defineCommand } from "citty";

export const doctorCommand = defineCommand({
    meta: {
        name: "doctor",
        description:
            "Diagnose agentic configuration across harnesses: inventory, classify, and evaluate preconditions",
    },
    args: DOCTOR_ARGS,
    async run({ args }) {
        try {
            process.exitCode = await runDoctorCommand(
                args,
                processDoctorEnvironment(),
            );
        } catch (error: unknown) {
            throw toTerminalSafeError(error);
        }
    },
});
