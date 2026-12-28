"""Bounded local document extraction. No shell, URLs, macros or external references."""
import pathlib, subprocess, sys, tempfile, zipfile, xml.etree.ElementTree as ET
from PIL import Image

MAX_OUTPUT = 480_000
MAX_PAGES = 30
Image.MAX_IMAGE_PIXELS = 25_000_000

def command(args, timeout=25):
    result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            timeout=timeout, check=True)
    if len(result.stdout) > MAX_OUTPUT:
        raise ValueError("Extracted text exceeds the document limit")
    return result.stdout.decode("utf-8", errors="strict")

def image_text(file, language):
    with Image.open(file) as im:
        if im.format not in ("PNG", "JPEG") or im.width * im.height > Image.MAX_IMAGE_PIXELS:
            raise ValueError("Unsupported image dimensions or encoding")
        im.verify()
    return command(["tesseract", str(file), "stdout", "-l", language], 40)

def docx(file):
    with zipfile.ZipFile(file) as archive:
        info = archive.getinfo("word/document.xml")
        if info.file_size > 2_000_000 or len(archive.infolist()) > 2000:
            raise ValueError("DOCX exceeds the extraction limit")
        root = ET.fromstring(archive.read(info))
    ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    lines = []
    for para in root.iter(ns + "p"):
        lines.append("".join(node.text or "" if node.tag == ns+"t" else "\t" if node.tag == ns+"tab" else "\n"
                             for node in para.iter() if node.tag in (ns+"t", ns+"tab", ns+"br")))
    return "\n".join(lines)

def pdf(file, language):
    info = command(["pdfinfo", str(file)])
    pages = next(int(line.split(":")[1]) for line in info.splitlines() if line.startswith("Pages:"))
    if not 1 <= pages <= MAX_PAGES:
        raise ValueError("PDF must have at most 30 pages; split longer documents")
    extracted = command(["pdftotext", "-layout", "-enc", "UTF-8", str(file), "-"]).split("\f")
    if len(extracted) < pages:
        raise ValueError("Could not extract all PDF pages")
    if all(x.strip() for x in extracted[:pages]):
        return "\n".join(extracted[:pages]), False
    # OCR empty pages only. Bound expensive scans individually; caller also has a total timeout.
    missing = [i for i in range(pages) if not extracted[i].strip()]
    if len(missing) > 8:
        raise ValueError("At most 8 scanned pages per PDF; split the document or provide selectable text")
    with tempfile.TemporaryDirectory() as work:
        for i in missing:
            prefix = pathlib.Path(work) / "page"
            subprocess.run(["pdftoppm", "-f", str(i+1), "-l", str(i+1), "-scale-to", "2200", "-singlefile", "-png", str(file), str(prefix)],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20, check=True)
            extracted[i] = image_text(str(prefix)+".png", language)
            if not extracted[i].strip():
                raise ValueError("OCR could not read a page")
    return "\n".join(extracted[:pages]), True

if __name__ == "__main__":
    import json
    try:
        file, ext, lang = sys.argv[1:]
        if lang not in ("eng", "hin+eng"):
            raise ValueError("Unsupported OCR language")
        if ext == ".docx":
            text, ocr = docx(file), False
        elif ext == ".pdf":
            text, ocr = pdf(file, lang)
        elif ext in (".png", ".jpg", ".jpeg"):
            text, ocr = image_text(file, lang), True
        else:
            raise ValueError("Unsupported format")
        if not text.strip() or len(text.encode("utf-8")) > MAX_OUTPUT:
            raise ValueError("Empty or oversized extracted text")
        print(json.dumps({"text": text, "ocr": ocr}, ensure_ascii=False))
    except Exception as error:
        print(json.dumps({"error": str(error)[:400]}, ensure_ascii=False))
        sys.exit(1)
