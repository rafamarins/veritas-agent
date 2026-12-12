"""Read detached HTML and PDF pages without executing publisher scripts."""

from io import BytesIO

from bs4 import BeautifulSoup
from pypdf import PdfReader

EXCLUDED = (
    "nav,footer,aside,form,dialog,script,style,noscript,template,[hidden],"
    '[role="navigation"],[aria-hidden="true"],.breadcrumb,.breadcrumbs'
)


def html_passages(html: str) -> list[dict]:
    document = BeautifulSoup(html, "html.parser")
    for node in document.select(EXCLUDED):
        node.decompose()
    title = document.find("h1")
    root = None
    if title:
        root = next(
            (
                parent
                for parent in title.parents
                if parent.name in {"main", "article"} or parent.get("role") == "main"
            ),
            None,
        )
    root = root or document.select_one('main,[role="main"]') or document.body or document
    started = not title or not any(parent is root for parent in title.parents)
    heading = ""
    rows = []
    for node in root.select("h1,h2,h3,h4,h5,p,li,td"):
        if node is title:
            started = True
        if not started or node.select_one("p,li,td,h2,h3"):
            continue
        text = " ".join(node.get_text().split())
        if node.name.startswith("h"):
            heading = text
        elif 35 <= len(text) <= 6000 and not node.select_one("button,input"):
            rows.append({"heading": heading, "text": text})
    return rows


def extract(data: bytes) -> list[dict]:
    if not data.startswith(b"%PDF"):
        return html_passages(data.decode("utf-8", errors="replace"))
    rows = []
    for number, page in enumerate(PdfReader(BytesIO(data)).pages, start=1):
        text = " ".join(page.extract_text().split())
        if text:
            rows.append({"heading": f"Page {number}", "text": text})
    return rows
