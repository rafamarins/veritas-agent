"""Check publisher text boundaries for both supported formats."""

from io import BytesIO

from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from veritas_agent.ingestion.extract import extract


def test_article_excludes_navigation_hidden_text_and_nested_duplicates():
    paragraph = "Check the council records for information on the property."
    html = f"""
    <main><p>{paragraph}</p><article>
    <p>{paragraph}</p><h1>First home</h1>
    <nav><p>{paragraph}</p></nav><div hidden><p>{paragraph}</p></div>
    <h2>Records</h2><ul><li><p>{paragraph}</p></li></ul>
    <p>{paragraph}<button>Next</button></p>
    </article><p>{paragraph}</p></main>
    """
    assert extract(html.encode()) == [{"heading": "Records", "text": paragraph}]


def test_pdf_preserves_page_numbers_and_omits_blank_pages():
    writer = PdfWriter()
    writer.add_blank_page(500, 600)
    page = writer.add_blank_page(500, 600)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
    )
    content = DecodedStreamObject()
    content.set_data(b"BT /F1 12 Tf 30 500 Td (Check   council records.) Tj ET")
    page[NameObject("/Contents")] = content
    output = BytesIO()
    writer.write(output)
    assert extract(output.getvalue()) == [{"heading": "Page 2", "text": "Check council records."}]
