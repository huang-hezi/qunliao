// privileged bridge rev 0523: host-only contracts live here.
import { execFile} from "node:child_process";
import { mkdtemp, rm, writeFile} from "node:fs/promises";
import { tmpdir} from "node:os";
import { join} from "node:path";
import { promisify} from "node:util";
import {
definePrivilegedContracts,
definePrivilegedHandlers,
z,
} from "@hatch/space-sdk";

const execFileAsync = promisify(execFile);

export const privileged = definePrivilegedContracts({
extractFileText: {
request: z.object({
name: z.string().min(1).max(240),
dataBase64: z.string().min(1).max(28_000_000),
}),
response: z.object({
ok: z.boolean(),
text: z.string(),
error: z.string(),
}),
timeoutMs: 60_000,
},
});

const MAX_EXTRACT_CHARS = 20_000;

const PYTHON_EXTRACT = `
import sys
path, ext = sys.argv[1], sys.argv[2]
out = []
if ext == "docx":
import docx
doc = docx.Document(path)
out.extend(p.text for p in doc.paragraphs if p.text.strip())
for table in doc.tables:
for row in table.rows:
cells = [c.text.strip() for c in row.cells]
if any(cells):
out.append("\\t".join(cells))
elif ext == "xlsx":
import openpyxl
wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
for ws in wb.worksheets:
out.append(f"")
for row in ws.iter_rows(values_only=True):
cells = ["" if v is None else str(v) for v in row]
if any(c.strip() for c in cells):
out.append("\\t".join(cells))
else:
raise SystemExit("unsupported")
sys.stdout.write("\\n".join(out))
`;

async function extractFileText(args: {
name: string;
dataBase64: string;
}): Promise<{ ok: boolean; text: string; error: string}> {
const ext = (args.name.split(".").pop()?? "").toLowerCase();
const bytes = Buffer.from(args.dataBase64, "base64");
if (bytes.length === 0) return { ok: false, text: "", error: "文件是空的"};
if (["txt", "md", "markdown", "csv", "json", "log", "xml"].includes(ext)) {
const text = bytes.toString("utf8").replace(/\u0000/g, "").trim();
return text
? { ok: true, text: text.slice(0, MAX_EXTRACT_CHARS), error: ""}
: { ok: false, text: "", error: "文件里没有可读文字"};
}
if (!["pdf", "docx", "xlsx"].includes(ext)) {
return { ok: false, text: "", error: "暂不支持这种文件格式"};
}
const dir = await mkdtemp(join(tmpdir(), "aiqun-attach-"));
const path = join(dir, `attachment.${ext}`);
try {
await writeFile(path, bytes);
const { stdout} =
ext === "pdf"
? await execFileAsync("pdftotext", ["-layout", path, "-"], {
timeout: 45_000,
maxBuffer: 4 * 1024 * 1024,
})
: await execFileAsync("python3", ["-c", PYTHON_EXTRACT, path, ext], {
timeout: 45_000,
maxBuffer: 4 * 1024 * 1024,
});
const text = stdout.replace(/\u0000/g, "").trim();
if (!text) {
return {
ok: false,
text: "",
error:
ext === "pdf"
? "这个 PDF 没提取到文字（可能是扫描件）"
: "文件里没有可读文字",
};
}
return { ok: true, text: text.slice(0, MAX_EXTRACT_CHARS), error: ""};
} catch {
return { ok: false, text: "", error: "文件文字提取失败"};
} finally {
await rm(dir, { recursive: true, force: true}).catch(() => undefined);
}
}

export const privilegedHandlers = definePrivilegedHandlers(privileged, {
extractFileText,
});
