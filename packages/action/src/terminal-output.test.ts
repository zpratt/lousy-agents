import { describe, expect, it } from "vitest";
import { summarySection } from "./summary-markdown.js";
import { formatWorkflowCommand } from "./workflow-commands.js";

const MESSAGE = "a\u001bb\u009bc\u202ed\ne";

describe("action output", () => {
    describe("when a message holds control characters", () => {
        it("should escape them in a workflow command and keep line breaks encoded", () => {
            const command = formatWorkflowCommand({
                severity: "warning",
                ruleId: "rule\u001b",
                message: MESSAGE,
            });

            expect(command).toBe(
                "::warning title=rule\\u001b::a\\u001bb\\u009bc\\u202ed%0Ae",
            );
        });

        it("should escape them in the job summary", () => {
            const content = summarySection([
                {
                    filePath: "/repo",
                    line: 1,
                    severity: "warning",
                    message: MESSAGE,
                    ruleId: "rule",
                    target: "instruction",
                },
            ]);

            expect(content).toContain("a\\\\u001bb\\\\u009bc\\\\u202ed e");
        });
    });
});
