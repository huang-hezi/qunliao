// privileged bridge rev 0523: host-only contracts live here.
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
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
  // 头像显示版（性能第一档）：原图居中裁方、缩到 256px、WebP 压缩，
  // 页面只加载显示版，原图保留可回退。
  makeAvatarDisplay: {
    request: z.object({
      dataBase64: z.string().min(1).max(8_000_000),
      mimeType: z.string().min(1).max(80),
    }),
    response: z.object({
      ok: z.boolean(),
      dataBase64: z.string(),
      mimeType: z.string(),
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
}): Promise<{ ok: boolean; text: string; error: string }> {
  const ext = (args.name.split(".").pop() ?? "").toLowerCase();
  const bytes = Buffer.from(args.dataBase64, "base64");
  if (bytes.length === 0) return { ok: false, text: "", error: "文件是空的" };
  if (["txt", "md", "markdown", "csv", "json", "log", "xml"].includes(ext)) {
    const text = bytes.toString("utf8").replace(/\u0000/g, "").trim();
    return text
      ? { ok: true, text: text.slice(0, MAX_EXTRACT_CHARS), error: "" }
      : { ok: false, text: "", error: "文件里没有可读文字" };
  }
  if (!["pdf", "docx", "xlsx"].includes(ext)) {
    return { ok: false, text: "", error: "暂不支持这种文件格式" };
  }
  const dir = await mkdtemp(join(tmpdir(), "aiqun-attach-"));
  const path = join(dir, `attachment.${ext}`);
  try {
    await writeFile(path, bytes);
    const { stdout } =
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
    return { ok: true, text: text.slice(0, MAX_EXTRACT_CHARS), error: "" };
  } catch {
    return { ok: false, text: "", error: "文件文字提取失败" };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

const PYTHON_AVATAR = `
import base64, io, sys
from PIL import Image, ImageOps
raw = base64.b64decode(sys.stdin.read())
img = Image.open(io.BytesIO(raw))
img = ImageOps.exif_transpose(img).convert("RGB")
side = min(img.width, img.height)
left = (img.width - side) // 2
top = (img.height - side) // 2
img = img.crop((left, top, left + side, top + side)).resize((256, 256), Image.LANCZOS)
buf = io.BytesIO()
img.save(buf, format="WEBP", quality=82)
sys.stdout.write(base64.b64encode(buf.getvalue()).decode())
`;

async function makeAvatarDisplay(args: {
  dataBase64: string;
  mimeType: string;
}): Promise<{
  ok: boolean;
  dataBase64: string;
  mimeType: string;
  error: string;
}> {
  try {
    const { stdout } = await new Promise<{ stdout: string }>(
      (resolve, reject) => {
        const child = execFile(
          "python3",
          ["-c", PYTHON_AVATAR],
          { timeout: 45_000, maxBuffer: 8 * 1024 * 1024 },
          (error, stdout) => {
            if (error && !stdout) reject(error);
            else resolve({ stdout });
          },
        );
        child.stdin?.end(args.dataBase64);
      },
    );
    const dataBase64 = stdout.trim();
    if (!dataBase64) throw new Error("empty");
    return { ok: true, dataBase64, mimeType: "image/webp", error: "" };
  } catch {
    return { ok: false, dataBase64: "", mimeType: "", error: "头像压缩失败" };
  }
}

export const privilegedHandlers = definePrivilegedHandlers(privileged, {
  extractFileText,
  makeAvatarDisplay,
});
