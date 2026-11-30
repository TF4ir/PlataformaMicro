"""R4.3 Integration & Security Tests for Inline PDF/PPTX Question Generation & Manual Authoring.

Covers:
1. Pure memory-only PDF/PPTX text extraction (`pypdf` + `python-pptx` incl. speaker notes).
2. Truncation (>30 pages capped at 30 with `was_truncated=True`), invalid extension (`.docx`),
   spoofed magic bytes, oversized upload (>10 MB -> HTTP 413), scanned/empty PDF (`422 EMPTY_OR_SCANNED_DOCUMENT`),
   and PPTX ZIP bomb rejection (`422 ZIP_BOMB_DETECTED`).
3. Serverless E2E endpoints (`POST /api/v1/content-generation/jobs/from-file`, `from-text`)
   generating drafts linked to KC in quarantine (`status='draft'`), editing, rejecting,
   approving -> canonical bank -> attaching directly to quiz via `POST /api/v1/activities`.
4. Manual canonical question authoring & editing (`POST /questions`, `PATCH /questions/{id}`).
5. Strict multi-tenant & section-ownership RBAC (403 cross-course, 404 cross-tenant, 403 student).
"""

from __future__ import annotations

import io
import os
import uuid
import zipfile
from datetime import UTC, datetime, timedelta

import asyncpg
import jwt
import pytest
from httpx import ASGITransport, AsyncClient
from pptx import Presentation
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from app.content_generation.dependencies import get_question_generation_service
from app.content_generation.document_extractor import (
    EmptyOrScannedDocumentError,
    InvalidInlineDocumentError,
    extract_document_from_bytes,
)
from app.content_generation.exceptions import FileTooLargeError
from app.content_generation.providers.mock_provider import (
    MockQuestionGenerationProvider,
)
from app.content_generation.services.question_generation_service import (
    QuestionGenerationService,
)
from app.core.config import settings
from app.main import app

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://postgres:postgres@localhost:5432/plataformamicro_test",
)


def _create_jwt(user_id: uuid.UUID, tenant_id: uuid.UUID, role: str, email: str) -> str:
    now = datetime.now(UTC)
    payload = {
        "iss": "http://127.0.0.1:54321/auth/v1",
        "sub": str(user_id),
        "email": email,
        "role": "authenticated",
        "app_metadata": {"provider": "email", "role": role, "tenant_id": str(tenant_id)},
        "user_metadata": {"role": role, "tenant_id": str(tenant_id)},
        "tenant_id": str(tenant_id),
        "aud": "authenticated",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=2)).timestamp()),
    }
    return jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")


def _build_digital_pdf(pages: list[str]) -> bytes:
    """Create a real multi-page PDF with digital text via pypdf."""
    writer = PdfWriter()
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    font_ref = writer._add_object(font)
    for page_text in pages:
        page = writer.add_blank_page(width=612, height=792)
        resources = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_ref})}
        )
        page[NameObject("/Resources")] = resources
        if page_text:
            escaped = (
                page_text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            )
            stream = DecodedStreamObject()
            stream.set_data(f"BT /F1 12 Tf 72 720 Td ({escaped}) Tj ET".encode("latin-1"))
            page[NameObject("/Contents")] = writer._add_object(stream)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def _build_pptx_with_notes(slides: list[tuple[str, str, str | None]]) -> bytes:
    """Create a real PPTX presentation in memory with title, body, and optional speaker notes."""
    prs = Presentation()
    layout = prs.slide_layouts[1]
    for title_txt, body_txt, notes_txt in slides:
        slide = prs.slides.add_slide(layout)
        if slide.shapes.title:
            slide.shapes.title.text = title_txt
        if len(slide.placeholders) > 1:
            slide.placeholders[1].text = body_txt
        if notes_txt:
            notes_slide = slide.notes_slide
            notes_tf = notes_slide.notes_text_frame
            if notes_tf is not None:
                notes_tf.text = notes_txt
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def _build_zip_bomb_pptx() -> bytes:
    """Craft a small compressed PPTX payload whose uncompressed contents exceed 25 MB / 30x."""
    buf = io.BytesIO()
    huge_xml = b"<a:t>" + (b"A" * (27 * 1024 * 1024)) + b"</a:t>"
    with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("ppt/slides/slide1.xml", huge_xml)
    return buf.getvalue()


@pytest.fixture
async def r43_context():
    """Provision two isolated tenants, two teachers with distinct courses, and an enrolled student."""
    import app.content_generation.infrastructure.database as db_mod

    pool = await asyncpg.create_pool(DATABASE_URL, min_size=1, max_size=5)
    db_mod._POOL = pool

    tenant_a = uuid.uuid4()
    tenant_b = uuid.uuid4()
    teacher_1 = uuid.uuid4()
    teacher_2 = uuid.uuid4()
    teacher_b = uuid.uuid4()
    student_1 = uuid.uuid4()

    course_1 = uuid.uuid4()
    course_2 = uuid.uuid4()
    course_b = uuid.uuid4()
    sec_1 = uuid.uuid4()
    sec_2 = uuid.uuid4()
    sec_b = uuid.uuid4()
    unit_1 = uuid.uuid4()
    unit_2 = uuid.uuid4()
    unit_b = uuid.uuid4()
    kc_1 = uuid.uuid4()
    kc_2 = uuid.uuid4()
    kc_b = uuid.uuid4()

    async with pool.acquire() as conn:
        await conn.execute(
            "INSERT INTO tenants (id, name, slug) VALUES ($1, $2, $3), ($4, $5, $6);",
            tenant_a,
            "Colegio R4.3 A",
            f"r43-a-{tenant_a.hex[:8]}",
            tenant_b,
            "Colegio R4.3 B",
            f"r43-b-{tenant_b.hex[:8]}",
        )
        user_ids = [teacher_1, teacher_2, teacher_b, student_1]
        for uid, tid, code, name, role in [
            (teacher_1, tenant_a, f"DOC1-{teacher_1.hex[:6]}", "Docente R43 Uno", "teacher"),
            (teacher_2, tenant_a, f"DOC2-{teacher_2.hex[:6]}", "Docente R43 Dos", "teacher"),
            (teacher_b, tenant_b, f"DOCB-{teacher_b.hex[:6]}", "Docente R43 B", "teacher"),
            (student_1, tenant_a, f"EST1-{student_1.hex[:6]}", "Estudiante R43", "student"),
        ]:
            await conn.execute(
                "INSERT INTO auth.users (id, email) VALUES ($1, $2);",
                uid,
                f"{code.lower()}@r43.internal",
            )
            await conn.execute(
                "INSERT INTO profiles (id, tenant_id, student_code, full_name, role) VALUES ($1, $2, $3, $4, $5::user_role);",
                uid,
                tid,
                code,
                name,
                role,
            )

        await conn.execute(
            """
            INSERT INTO courses (id, tenant_id, code, name, is_active) VALUES
            ($1, $4, $6, 'Biología R4.3', true),
            ($2, $4, $7, 'Economía R4.3', true),
            ($3, $5, $8, 'Física B R4.3', true);
            """,
            course_1,
            course_2,
            course_b,
            tenant_a,
            tenant_b,
            f"C1-{course_1.hex[:6]}",
            f"C2-{course_2.hex[:6]}",
            f"CB-{course_b.hex[:6]}",
        )

        await conn.execute(
            """
            INSERT INTO sections (id, tenant_id, course_id, teacher_id, name) VALUES
            ($1, $4, $5, $7, '5.° A Bio'),
            ($2, $4, $6, $8, '5.° B Eco'),
            ($3, $9, $10, $11, '5.° B Fis');
            """,
            sec_1,
            sec_2,
            sec_b,
            tenant_a,
            course_1,
            course_2,
            teacher_1,
            teacher_2,
            tenant_b,
            course_b,
            teacher_b,
        )

        await conn.execute(
            "INSERT INTO enrollments (id, tenant_id, student_id, section_id, student_id_pseudo) VALUES ($1, $2, $3, $4, $5);",
            uuid.uuid4(),
            tenant_a,
            student_1,
            sec_1,
            uuid.uuid4(),
        )

        await conn.execute(
            """
            INSERT INTO units (id, tenant_id, course_id, title, order_index) VALUES
            ($1, $4, $5, 'Unidad Genética', 1),
            ($2, $4, $6, 'Unidad Macroeconomía', 1),
            ($3, $7, $8, 'Unidad Óptica', 1);
            """,
            unit_1,
            unit_2,
            unit_b,
            tenant_a,
            course_1,
            course_2,
            tenant_b,
            course_b,
        )

        await conn.execute(
            """
            INSERT INTO knowledge_components (id, tenant_id, unit_id, name, difficulty_prior, is_active) VALUES
            ($1, $4, $6, 'División celular y mitosis', 0.500, true),
            ($2, $4, $7, 'Inflación y poder adquisitivo', 0.550, true),
            ($3, $5, $8, 'Refracción de la luz', 0.450, true);
            """,
            kc_1,
            kc_2,
            kc_b,
            tenant_a,
            tenant_b,
            unit_1,
            unit_2,
            unit_b,
        )

    app.dependency_overrides[get_question_generation_service] = (
        lambda: QuestionGenerationService(provider=MockQuestionGenerationProvider())
    )

    try:
        yield {
            "pool": pool,
            "tenant_a": tenant_a,
            "tenant_b": tenant_b,
            "teacher_1": teacher_1,
            "teacher_2": teacher_2,
            "teacher_b": teacher_b,
            "student_1": student_1,
            "course_1": course_1,
            "sec_1": sec_1,
            "kc_1": kc_1,
            "kc_2": kc_2,
            "kc_b": kc_b,
        }
    finally:
        app.dependency_overrides.pop(get_question_generation_service, None)
        async with pool.acquire() as conn:
            await conn.execute("DELETE FROM activity_sections WHERE activity_id IN (SELECT id FROM activities WHERE tenant_id IN ($1, $2));", tenant_a, tenant_b)
            await conn.execute("DELETE FROM activity_questions WHERE activity_id IN (SELECT id FROM activities WHERE tenant_id IN ($1, $2));", tenant_a, tenant_b)
            await conn.execute("DELETE FROM activities WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
            await conn.execute("DELETE FROM question_drafts WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
            await conn.execute("DELETE FROM question_options WHERE question_id IN (SELECT id FROM questions WHERE tenant_id IN ($1, $2));", tenant_a, tenant_b)
            await conn.execute("DELETE FROM questions WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
            await conn.execute("DELETE FROM content_generation_jobs WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
            await conn.execute("DELETE FROM knowledge_components WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
            await conn.execute("DELETE FROM units WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
            await conn.execute("DELETE FROM enrollments WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
            await conn.execute("DELETE FROM sections WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
            await conn.execute("DELETE FROM courses WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
            await conn.execute("DELETE FROM profiles WHERE tenant_id IN ($1, $2);", tenant_a, tenant_b)
            await conn.execute("DELETE FROM auth.users WHERE id = ANY($1::uuid[]);", user_ids)
            await conn.execute("DELETE FROM tenants WHERE id IN ($1, $2);", tenant_a, tenant_b)
        await pool.close()
        db_mod._POOL = None


def test_unit_extractor_pdf_pptx_notes_and_truncation():
    """Unit verify PDF, PPTX + speaker notes, 30-page truncation, and security guards."""
    # 1. Valid 2-page PDF
    pdf_bytes = _build_digital_pdf(
        [
            "En la profase de la mitosis la cromatina se condensa formando cromosomas visibles y el huso mitotico comienza a organizarse.",
            "Durante la anafase las cromatidas hermanas se separan hacia polos opuestos de la celula garantizando igual material genetico.",
        ]
    )
    res_pdf = extract_document_from_bytes(file_bytes=pdf_bytes, filename="guia mitosis.pdf")
    assert res_pdf.source_type == "pdf"
    assert res_pdf.pages_or_slides_total == 2
    assert res_pdf.pages_or_slides_processed == 2
    assert res_pdf.was_truncated is False
    assert "profase" in res_pdf.extracted_text

    # 2. Valid PPTX including speaker notes
    pptx_bytes = _build_pptx_with_notes(
        [
            (
                "Ciclo celular y mitosis",
                "La mitosis produce dos celulas hijas diploides identicas a la progenitora en organismos eucariotas.",
                "Recordar a los estudiantes comparar mitosis con meiosis durante la exposicion oral.",
            )
        ]
    )
    res_pptx = extract_document_from_bytes(file_bytes=pptx_bytes, filename="clase_mitosis.pptx")
    assert res_pptx.source_type == "pptx"
    assert res_pptx.pages_or_slides_total == 1
    assert "[Notas]: Recordar a los estudiantes comparar mitosis con meiosis" in res_pptx.extracted_text

    # 3. >30 pages gets truncated safely at 30 pages
    pages_35 = [
        f"Pagina {i + 1}: La replicacion del ADN ocurre en la fase S de la interfase antes de entrar en division celular."
        for i in range(35)
    ]
    res_trunc = extract_document_from_bytes(
        file_bytes=_build_digital_pdf(pages_35),
        filename="largo.pdf",
    )
    assert res_trunc.pages_or_slides_total == 35
    assert res_trunc.pages_or_slides_processed == 30
    assert res_trunc.was_truncated is True

    # 4. Disallowed extension
    with pytest.raises(InvalidInlineDocumentError) as exc_ext:
        extract_document_from_bytes(file_bytes=b"%PDF-1.4 content", filename="guia.docx")
    assert exc_ext.value.code == "UNSUPPORTED_FILE_EXTENSION"

    # 5. Spoofed magic bytes
    with pytest.raises(InvalidInlineDocumentError) as exc_magic:
        extract_document_from_bytes(file_bytes=b"MZ\x90\x00not a pdf", filename="fake.pdf")
    assert exc_magic.value.code == "INVALID_FILE_SIGNATURE"

    # 6. Scanned/empty PDF (< 120 useful chars) -> 422 EMPTY_OR_SCANNED_DOCUMENT
    empty_pdf = _build_digital_pdf(["   "])
    with pytest.raises(EmptyOrScannedDocumentError) as exc_empty:
        extract_document_from_bytes(file_bytes=empty_pdf, filename="escaneado.pdf")
    assert exc_empty.value.code == "EMPTY_OR_SCANNED_DOCUMENT"
    assert exc_empty.value.status_code == 422

    # 7. File > 10 MB -> 413 FILE_TOO_LARGE
    with pytest.raises(FileTooLargeError) as exc_big:
        extract_document_from_bytes(
            file_bytes=b"%PDF-" + (b"0" * (10 * 1024 * 1024 + 5)),
            filename="pesado.pdf",
        )
    assert exc_big.value.status_code == 413

    # 8. PPTX ZIP bomb -> 422 ZIP_BOMB_DETECTED
    bomb_bytes = _build_zip_bomb_pptx()
    assert len(bomb_bytes) < 200_000
    with pytest.raises(InvalidInlineDocumentError) as exc_bomb:
        extract_document_from_bytes(file_bytes=bomb_bytes, filename="bomb.pptx")
    assert exc_bomb.value.code == "ZIP_BOMB_DETECTED"


@pytest.mark.asyncio
async def test_r43_inline_pdf_pptx_e2e_draft_approval_and_activity_assembly(r43_context):
    """Full flow: PDF/PPTX upload -> quarantine drafts -> edit/reject/approve -> canonical bank -> create activity."""
    ctx = r43_context
    t1_jwt = _create_jwt(ctx["teacher_1"], ctx["tenant_a"], "teacher", "doc1@r43.internal")
    headers = {"Authorization": f"Bearer {t1_jwt}"}

    pdf_bytes = _build_digital_pdf(
        [
            "La mitosis comprende cuatro fases principales: profase, metafase, anafase y telofase, asegurando la distribucion equitativa de los cromosomas replicados entre las celulas hijas."
        ]
    )

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Legacy async worker endpoint remains 503 when disabled
        orig_worker_flag = settings.CONTENT_GENERATION_WORKER_ENABLED
        settings.CONTENT_GENERATION_WORKER_ENABLED = False
        try:
            legacy_res = await client.post(
                "/api/v1/content-generation/jobs",
                headers=headers,
                json={
                    "storage_path": f"{ctx['tenant_a']}/legacy.pdf",
                    "original_filename": "legacy.pdf",
                    "mime_type": "application/pdf",
                    "file_size_bytes": 1000,
                    "file_checksum": "a" * 64,
                },
            )
            assert legacy_res.status_code == 503
        finally:
            settings.CONTENT_GENERATION_WORKER_ENABLED = orig_worker_flag

        # 2. Scanned PDF returns 422 EMPTY_OR_SCANNED_DOCUMENT cleanly
        scanned_res = await client.post(
            "/api/v1/content-generation/jobs/from-file",
            headers=headers,
            files={"file": ("escaneado.pdf", _build_digital_pdf(["Solo titulo"]), "application/pdf")},
            data={"knowledge_component_id": str(ctx["kc_1"]), "question_count": "2"},
        )
        assert scanned_res.status_code == 422
        assert scanned_res.json()["code"] == "EMPTY_OR_SCANNED_DOCUMENT"

        # 3. Oversized >10 MB returns 413 FILE_TOO_LARGE
        big_res = await client.post(
            "/api/v1/content-generation/jobs/from-file",
            headers=headers,
            files={"file": ("gigante.pdf", b"%PDF-" + (b"x" * (10 * 1024 * 1024 + 10)), "application/pdf")},
            data={"knowledge_component_id": str(ctx["kc_1"]), "question_count": "2"},
        )
        assert big_res.status_code == 413

        # 4. Valid PDF inline generation creates job + 2 drafts in quarantine
        pdf_res = await client.post(
            "/api/v1/content-generation/jobs/from-file",
            headers=headers,
            files={"file": ("guia_mitosis.pdf", pdf_bytes, "application/pdf")},
            data={
                "knowledge_component_id": str(ctx["kc_1"]),
                "course_id": str(ctx["course_1"]),
                "question_count": "2",
                "difficulty": "0.5",
                "instructions": "Enfocar en las fases de separacion cromosomica",
            },
        )
        assert pdf_res.status_code == 201, pdf_res.text
        pdf_body = pdf_res.json()
        assert pdf_body["job"]["status"] == "review_required"
        assert pdf_body["extraction"]["source_type"] == "pdf"
        assert pdf_body["extraction"]["was_truncated"] is False
        assert len(pdf_body["drafts"]) == 2
        draft_1, draft_2 = pdf_body["drafts"]
        assert draft_1["status"] == "draft"
        assert draft_1["knowledge_component_id"] == str(ctx["kc_1"])

        # Verify drafts are NOT in canonical bank until teacher approves
        bank_before = await client.get(
            f"/api/v1/content-generation/questions?course_id={ctx['course_1']}",
            headers=headers,
        )
        assert bank_before.status_code == 200
        assert bank_before.json() == []

        # 5. Teacher edits draft_1 and approves it -> moves to canonical bank
        edit_res = await client.patch(
            f"/api/v1/content-generation/drafts/{draft_1['id']}",
            headers=headers,
            json={"question_text": "¿En qué fase de la mitosis se separan las cromátidas hermanas?"},
        )
        assert edit_res.status_code == 200
        assert edit_res.json()["status"] == "edited"

        approve_res = await client.post(
            f"/api/v1/content-generation/drafts/{draft_1['id']}/approve",
            headers=headers,
            json={"knowledge_component_id": str(ctx["kc_1"])},
        )
        assert approve_res.status_code == 200
        approved_q_id = approve_res.json()["approved_question_id"]

        # 6. Teacher rejects draft_2 -> stays excluded from canonical bank
        reject_res = await client.post(
            f"/api/v1/content-generation/drafts/{draft_2['id']}/reject",
            headers=headers,
            json={"rejection_reason": "Prefiero otro enfoque evaluativo"},
        )
        assert reject_res.status_code == 200
        assert reject_res.json()["status"] == "rejected"

        # 7. PPTX inline generation works cleanly including speaker notes
        pptx_bytes = _build_pptx_with_notes(
            [
                (
                    "Mitosis vs Meiosis",
                    "La mitosis mantiene el numero cromosomico constante en celulas somaticas durante el crecimiento.",
                    "Nota docente: enfatizar que en la anafase mitotica migran cromatidas hermanas.",
                )
            ]
        )
        pptx_res = await client.post(
            "/api/v1/content-generation/jobs/from-file",
            headers=headers,
            files={
                "file": (
                    "presentacion.pptx",
                    pptx_bytes,
                    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                )
            },
            data={"knowledge_component_id": str(ctx["kc_1"]), "question_count": "1"},
        )
        assert pptx_res.status_code == 201, pptx_res.text
        assert pptx_res.json()["extraction"]["source_type"] == "pptx"
        assert len(pptx_res.json()["drafts"]) == 1

        # 8. Inline text fallback endpoint also generates review_required drafts
        text_res = await client.post(
            "/api/v1/content-generation/jobs/from-text",
            headers=headers,
            json={
                "knowledge_component_id": str(ctx["kc_1"]),
                "course_id": str(ctx["course_1"]),
                "source_text": (
                    "En la telofase mitotica se reorganiza la envoltura nuclear alrededor de cada "
                    "conjunto de cromosomas y comienza la citocinesis para separar el citoplasma."
                ),
                "question_count": 1,
            },
        )
        assert text_res.status_code == 201, text_res.text
        assert text_res.json()["extraction"]["source_type"] == "text"
        assert len(text_res.json()["drafts"]) == 1

        # 9. Teacher manually authors and edits a canonical question directly
        manual_res = await client.post(
            "/api/v1/content-generation/questions",
            headers=headers,
            json={
                "knowledge_component_id": str(ctx["kc_1"]),
                "question_text": "¿Cuál es el resultado final de la mitosis en una célula somática humana?",
                "options": [
                    {"text": "Dos células hijas diploides genéticamente idénticas", "is_correct": True},
                    {"text": "Cuatro gametos haploides recombinados", "is_correct": False},
                    {"text": "Una célula tetraploide sin núcleo definido", "is_correct": False},
                ],
                "explanation": "La mitosis conserva la ploidía original originando dos células genéticamente equivalentes.",
                "difficulty": 0.45,
            },
        )
        assert manual_res.status_code == 201, manual_res.text
        manual_q = manual_res.json()
        assert manual_q["source_draft_id"] is None
        assert len(manual_q["options"]) == 3
        assert [o["order_index"] for o in manual_q["options"]] == [1, 2, 3]

        patch_res = await client.patch(
            f"/api/v1/content-generation/questions/{manual_q['id']}",
            headers=headers,
            json={"difficulty": 0.65, "explanation": "Explicación actualizada por el docente."},
        )
        assert patch_res.status_code == 200
        assert patch_res.json()["difficulty"] == 0.65

        # 10. Canonical bank shows both approved AI draft & manual question, and /activities accepts both!
        bank_after = await client.get(
            f"/api/v1/content-generation/questions?course_id={ctx['course_1']}",
            headers=headers,
        )
        assert bank_after.status_code == 200
        bank_ids = {q["id"] for q in bank_after.json()}
        assert bank_ids == {approved_q_id, manual_q["id"]}

        act_res = await client.post(
            "/api/v1/activities",
            headers=headers,
            json={
                "title": "Evaluación de Mitosis R4.3",
                "course_id": str(ctx["course_1"]),
                "section_ids": [str(ctx["sec_1"])],
                "question_ids": [approved_q_id, manual_q["id"]],
                "activity_type": "formative",
            },
        )
        assert act_res.status_code == 201, act_res.text
        assert len(act_res.json()["questions"]) == 2


@pytest.mark.asyncio
async def test_r43_rbac_and_tenant_isolation(r43_context):
    """Enforce strict teacher course ownership, cross-tenant 404 isolation, and student 403 rejection."""
    ctx = r43_context
    t1_jwt = _create_jwt(ctx["teacher_1"], ctx["tenant_a"], "teacher", "doc1@r43.internal")
    t2_jwt = _create_jwt(ctx["teacher_2"], ctx["tenant_a"], "teacher", "doc2@r43.internal")
    st_jwt = _create_jwt(ctx["student_1"], ctx["tenant_a"], "student", "est1@r43.internal")

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Student cannot call from-text or create manual questions -> 403
        st_text = await client.post(
            "/api/v1/content-generation/jobs/from-text",
            headers={"Authorization": f"Bearer {st_jwt}"},
            json={
                "knowledge_component_id": str(ctx["kc_1"]),
                "source_text": (
                    "Texto curricular suficientemente extenso con más de ciento veinte caracteres "
                    "útiles para comprobar que el rol estudiante recibe HTTP 403 Forbidden."
                ),
            },
        )
        assert st_text.status_code == 403

        st_manual = await client.post(
            "/api/v1/content-generation/questions",
            headers={"Authorization": f"Bearer {st_jwt}"},
            json={
                "knowledge_component_id": str(ctx["kc_1"]),
                "question_text": "Pregunta no autorizada",
                "options": [
                    {"text": "Sí", "is_correct": True},
                    {"text": "No", "is_correct": False},
                ],
                "explanation": "Explicación",
            },
        )
        assert st_manual.status_code == 403

        # Teacher 2 cannot generate/create on Teacher 1's course KC -> 403
        t2_cross = await client.post(
            "/api/v1/content-generation/jobs/from-text",
            headers={"Authorization": f"Bearer {t2_jwt}"},
            json={
                "knowledge_component_id": str(ctx["kc_1"]),
                "source_text": (
                    "Texto curricular válido de mitosis con más de ciento veinte caracteres útiles "
                    "para verificar aislamiento estricto entre docentes de distintos cursos."
                ),
            },
        )
        assert t2_cross.status_code == 403

        # Teacher 1 cannot target Tenant B's KC -> 404 (prevents cross-tenant enumeration)
        t1_other_tenant = await client.post(
            "/api/v1/content-generation/questions",
            headers={"Authorization": f"Bearer {t1_jwt}"},
            json={
                "knowledge_component_id": str(ctx["kc_b"]),
                "question_text": "¿Qué es la refracción?",
                "options": [
                    {"text": "Cambio de dirección al cambiar de medio", "is_correct": True},
                    {"text": "Reflexión total sin medio", "is_correct": False},
                ],
                "explanation": "Ocurre por cambio de velocidad de propagación.",
            },
        )
        assert t1_other_tenant.status_code == 404
