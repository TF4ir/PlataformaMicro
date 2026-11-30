"""Repository for microcontents and content exposure telemetry."""

from __future__ import annotations

import json
import logging
import uuid
from datetime import UTC, datetime
from typing import Any

import asyncpg

from app.core.video_embed import (
    ensure_has_structured_text,
    extract_video_embed_dict,
    normalize_content_body_with_video,
)
from app.schemas.adaptation import LearningOriginEnum
from app.schemas.microcontents import (
    MicrocontentCreateRequest,
    MicrocontentDetailResponse,
    MicrocontentListItem,
    MicrocontentUpdateRequest,
    RecordExposureRequest,
    RecordExposureResponse,
    VideoEmbedMetadata,
)

logger = logging.getLogger(__name__)


def _decode_content_body(raw_body: Any) -> dict[str, Any]:
    if isinstance(raw_body, str):
        try:
            parsed = json.loads(raw_body)
            return parsed if isinstance(parsed, dict) else {"raw": raw_body}
        except (json.JSONDecodeError, TypeError, ValueError):
            return {"raw": raw_body}
    return dict(raw_body) if isinstance(raw_body, dict) else {}


def _build_video_embed(body_dict: dict[str, Any]) -> VideoEmbedMetadata | None:
    embed_dict = extract_video_embed_dict(body_dict)
    return VideoEmbedMetadata(**embed_dict) if embed_dict is not None else None


class MicrocontentRepository:
    def __init__(self, pool: asyncpg.Pool):
        self.pool = pool

    async def _is_teacher_assigned_to_course(
        self,
        conn: asyncpg.Connection,
        tenant_id: uuid.UUID,
        teacher_id: uuid.UUID,
        course_id: uuid.UUID | None,
    ) -> bool:
        if course_id is None:
            return False
        return bool(
            await conn.fetchval(
                """
                SELECT EXISTS (
                    SELECT 1
                    FROM sections s
                    WHERE s.course_id = $1
                      AND s.tenant_id = $2
                      AND s.teacher_id = $3
                );
                """,
                course_id,
                tenant_id,
                teacher_id,
            )
        )

    async def _resolve_kc_with_auth(
        self,
        conn: asyncpg.Connection,
        tenant_id: uuid.UUID,
        user_id: uuid.UUID,
        user_role: str,
        kc_id: uuid.UUID,
    ) -> asyncpg.Record:
        kc_row = await conn.fetchrow(
            """
            SELECT kc.id AS kc_id,
                   kc.name AS kc_name,
                   kc.is_active AS kc_is_active,
                   u.id AS unit_id,
                   u.title AS unit_title,
                   c.id AS course_id,
                   c.name AS course_name
            FROM knowledge_components kc
            LEFT JOIN units u ON kc.unit_id = u.id
            LEFT JOIN courses c ON u.course_id = c.id
            WHERE kc.id = $1 AND kc.tenant_id = $2
            """,
            kc_id,
            tenant_id,
        )
        if not kc_row:
            raise KeyError(f"Knowledge Component {kc_id} not found in tenant.")
        if user_role == "teacher":
            has_access = await self._is_teacher_assigned_to_course(
                conn, tenant_id, user_id, kc_row["course_id"]
            )
            if not has_access:
                raise PermissionError(
                    "No tienes secciones asignadas en el curso correspondiente a este componente de conocimiento."
                )
        return kc_row

    async def get_microcontent_by_id(
        self,
        tenant_id: uuid.UUID,
        microcontent_id: uuid.UUID,
        user_role: str,
        user_id: uuid.UUID,
    ) -> MicrocontentDetailResponse:
        """Fetch microcontent detail with KC and curricular hierarchy."""
        async with self.pool.acquire() as conn:
            query = """
                SELECT 
                    m.id,
                    m.tenant_id,
                    m.knowledge_component_id,
                    kc.name AS kc_name,
                    u.id AS unit_id,
                    u.title AS unit_title,
                    c.id AS course_id,
                    c.name AS course_name,
                    m.title,
                    m.content_type::text AS content_type,
                    m.content_body,
                    m.estimated_duration_seconds,
                    m.is_published,
                    m.created_at
                FROM microcontents m
                JOIN knowledge_components kc ON m.knowledge_component_id = kc.id
                LEFT JOIN units u ON kc.unit_id = u.id
                LEFT JOIN courses c ON u.course_id = c.id
                WHERE m.id = $1 AND m.tenant_id = $2
            """
            row = await conn.fetchrow(query, microcontent_id, tenant_id)
            if not row:
                raise KeyError(f"Microcontent {microcontent_id} not found in tenant.")

            if user_role == "student":
                has_in_progress_rec = bool(
                    await conn.fetchval(
                        """
                        SELECT EXISTS (
                            SELECT 1
                            FROM recommendations r
                            WHERE r.student_id = $1
                              AND r.tenant_id = $2
                              AND r.microcontent_id = $3
                              AND r.status = 'in_progress'::recommendation_status_enum
                              AND (r.expires_at IS NULL OR r.expires_at > now())
                        );
                        """,
                        user_id,
                        tenant_id,
                        microcontent_id,
                    )
                )
                if not row["is_published"] and not has_in_progress_rec:
                    raise PermissionError("This microcontent has not yet been published.")
                is_enrolled = bool(
                    await conn.fetchval(
                        """
                        SELECT EXISTS (
                            SELECT 1
                            FROM enrollments e
                            JOIN sections s ON s.id = e.section_id
                            WHERE e.student_id = $1
                              AND e.tenant_id = $2
                              AND s.course_id = $3
                        );
                        """,
                        user_id,
                        tenant_id,
                        row["course_id"],
                    )
                )
                if not is_enrolled and not has_in_progress_rec:
                    raise PermissionError("No estás matriculado en el curso de este microcontenido.")
            elif user_role == "teacher":
                has_access = await self._is_teacher_assigned_to_course(
                    conn, tenant_id, user_id, row["course_id"]
                )
                if not has_access:
                    raise PermissionError("No tienes permiso para acceder a microcontenidos de otro curso.")

            body_val = _decode_content_body(row["content_body"])

            return MicrocontentDetailResponse(
                id=row["id"],
                tenant_id=row["tenant_id"],
                knowledge_component_id=row["knowledge_component_id"],
                knowledge_component_name=row["kc_name"],
                unit_id=row["unit_id"],
                unit_title=row["unit_title"],
                course_id=row["course_id"],
                course_name=row["course_name"],
                title=row["title"],
                content_type=row["content_type"],
                content_body=body_val,
                video_embed=_build_video_embed(body_val),
                estimated_duration_seconds=row["estimated_duration_seconds"],
                is_published=row["is_published"],
                created_at=row["created_at"],
            )

    async def record_exposure(
        self,
        tenant_id: uuid.UUID,
        student_id: uuid.UUID,
        microcontent_id: uuid.UUID,
        payload: RecordExposureRequest,
    ) -> RecordExposureResponse:
        """Persist exposure event to content_exposure_events (append-only) and complete recommendation if linked."""
        async with self.pool.acquire() as conn:
            # 1. Resolve student pseudonym
            pseudo = await conn.fetchval(
                "SELECT student_id_pseudo FROM enrollments WHERE student_id = $1 AND tenant_id = $2 LIMIT 1",
                student_id,
                tenant_id,
            )
            if not pseudo:
                pseudo = uuid.uuid4()

            # 2. Resolve KC ID from microcontent
            kc_id = await conn.fetchval(
                "SELECT knowledge_component_id FROM microcontents WHERE id = $1 AND tenant_id = $2",
                microcontent_id,
                tenant_id,
            )
            if not kc_id:
                raise KeyError(f"Microcontent {microcontent_id} does not exist in tenant.")

            # Validate origin and recommendation_id
            origin_val = payload.origin
            rec_id = payload.recommendation_id

            if origin_val == LearningOriginEnum.RECOMMENDATION:
                if not rec_id:
                    raise ValueError("recommendation_id is required when origin is 'recommendation'.")
            elif rec_id is not None and origin_val is None:
                origin_val = LearningOriginEnum.RECOMMENDATION
            elif origin_val is not None:
                if rec_id is not None:
                    raise ValueError("recommendation_id must be null when origin is not 'recommendation'.")
            else:
                origin_val = LearningOriginEnum.DIRECT

            if origin_val == LearningOriginEnum.RECOMMENDATION and rec_id is not None:
                rec_row = await conn.fetchrow(
                    """
                    SELECT id, student_id, tenant_id, microcontent_id, status::text AS status
                    FROM recommendations
                    WHERE id = $1;
                    """,
                    rec_id,
                )
                if not rec_row:
                    raise KeyError(f"Recommendation {rec_id} not found.")
                if rec_row["student_id"] != student_id or rec_row["tenant_id"] != tenant_id:
                    raise PermissionError(f"Recommendation {rec_id} does not belong to student.")
                if rec_row["microcontent_id"] != microcontent_id:
                    raise ValueError(f"Recommendation {rec_id} does not match microcontent {microcontent_id}.")
                if rec_row["status"] not in ("in_progress", "pending"):
                    raise ValueError(f"Recommendation {rec_id} is not in progress (current: {rec_row['status']}).")

            origin_str = origin_val.value if hasattr(origin_val, "value") else str(origin_val)

            # 3. Check idempotency on content_exposure_events
            existing_event = await conn.fetchrow(
                "SELECT id, event_timestamp, origin::text, recommendation_id FROM content_exposure_events WHERE idempotency_key = $1",
                payload.idempotency_key,
            )
            if existing_event:
                return RecordExposureResponse(
                    event_id=existing_event["id"],
                    microcontent_id=microcontent_id,
                    knowledge_component_id=kc_id,
                    exposure_type=payload.exposure_type,
                    origin=existing_event["origin"] or origin_val,
                    recommendation_id=existing_event["recommendation_id"] or rec_id,
                    recorded_at=existing_event["event_timestamp"],
                    recommendation_completed=False,
                )

            # 4. Insert into content_exposure_events
            event_id = uuid.uuid4()
            now = datetime.now(UTC)
            meta_json = json.dumps(payload.metadata or {})

            await conn.execute(
                """
                INSERT INTO content_exposure_events (
                    id, tenant_id, student_id, student_id_pseudo, microcontent_id,
                    knowledge_component_id, exposure_type, started_at, completed_at,
                    duration_seconds, active_reading_seconds, completion_status,
                    session_id, idempotency_key, metadata, origin, recommendation_id,
                    event_timestamp, created_at
                ) VALUES (
                    $1, $2, $3, $4, $5,
                    $6, $7::exposure_type_enum, $8, $9,
                    $10, $11, $12::exposure_completion_status_enum,
                    $13, $14, $15::jsonb, $16::learning_origin_enum, $17,
                    $18, $18
                )
                """,
                event_id,
                tenant_id,
                student_id,
                pseudo,
                microcontent_id,
                kc_id,
                payload.exposure_type,
                payload.started_at,
                payload.completed_at or now,
                payload.duration_seconds,
                payload.active_reading_seconds or payload.duration_seconds,
                payload.completion_status,
                payload.session_id,
                payload.idempotency_key,
                meta_json,
                origin_str,
                rec_id,
                now,
            )

            # 5. Atomically complete recommendation if legacy pending
            rec_completed = False
            if rec_id:
                upd = await conn.execute(
                    """
                    UPDATE recommendations
                    SET status = 'completed'::recommendation_status_enum,
                        completed_at = $1
                    WHERE id = $2 AND student_id = $3 AND tenant_id = $4 AND status = 'pending'
                    """,
                    now,
                    rec_id,
                    student_id,
                    tenant_id,
                )
                rec_completed = upd == "UPDATE 1"

            return RecordExposureResponse(
                event_id=event_id,
                microcontent_id=microcontent_id,
                knowledge_component_id=kc_id,
                exposure_type=payload.exposure_type,
                origin=origin_val,
                recommendation_id=rec_id,
                recorded_at=now,
                recommendation_completed=rec_completed,
            )

    async def list_microcontents(
        self,
        tenant_id: uuid.UUID,
        *,
        user_role: str = "admin",
        user_id: uuid.UUID | None = None,
        course_id: uuid.UUID | None = None,
        unit_id: uuid.UUID | None = None,
        kc_id: uuid.UUID | None = None,
        is_published: bool | None = None,
    ) -> list[MicrocontentListItem]:
        """List microcontents scoped cleanly to authorized courses for students and teachers."""
        async with self.pool.acquire() as conn:
            query = """
                SELECT 
                    m.id,
                    m.tenant_id,
                    m.knowledge_component_id,
                    kc.name AS kc_name,
                    c.id AS course_id,
                    u.title AS unit_title,
                    c.name AS course_name,
                    m.title,
                    m.content_type::text AS content_type,
                    m.estimated_duration_seconds,
                    (m.content_body ? 'video_embed' AND COALESCE(m.content_body->'video_embed'->>'url', '') <> '') AS has_video,
                    m.is_published,
                    m.created_by,
                    m.created_at
                FROM microcontents m
                JOIN knowledge_components kc ON m.knowledge_component_id = kc.id
                LEFT JOIN units u ON kc.unit_id = u.id
                LEFT JOIN courses c ON u.course_id = c.id
                WHERE m.tenant_id = $1
            """
            params: list[Any] = [tenant_id]
            idx = 2

            if user_role == "student":
                if user_id is None:
                    return []
                query += " AND m.is_published = true"
                query += (
                    f" AND u.course_id IN ("
                    f"SELECT s.course_id FROM enrollments e "
                    f"JOIN sections s ON s.id = e.section_id "
                    f"WHERE e.student_id = ${idx} AND e.tenant_id = $1)"
                )
                params.append(user_id)
                idx += 1
            elif user_role == "teacher":
                if user_id is None:
                    return []
                query += (
                    f" AND u.course_id IN ("
                    f"SELECT s.course_id FROM sections s "
                    f"WHERE s.teacher_id = ${idx} AND s.tenant_id = $1)"
                )
                params.append(user_id)
                idx += 1
                if is_published is not None:
                    query += f" AND m.is_published = ${idx}"
                    params.append(is_published)
                    idx += 1
            elif is_published is not None:
                query += f" AND m.is_published = ${idx}"
                params.append(is_published)
                idx += 1

            if course_id:
                query += f" AND c.id = ${idx}"
                params.append(course_id)
                idx += 1

            if unit_id:
                query += f" AND u.id = ${idx}"
                params.append(unit_id)
                idx += 1

            if kc_id:
                query += f" AND m.knowledge_component_id = ${idx}"
                params.append(kc_id)
                idx += 1

            query += " ORDER BY m.created_at DESC"
            rows = await conn.fetch(query, *params)

            return [
                MicrocontentListItem(
                    id=r["id"],
                    tenant_id=r["tenant_id"],
                    knowledge_component_id=r["knowledge_component_id"],
                    knowledge_component_name=r["kc_name"],
                    course_id=r["course_id"],
                    unit_title=r["unit_title"],
                    course_name=r["course_name"],
                    title=r["title"],
                    content_type=r["content_type"],
                    estimated_duration_seconds=r["estimated_duration_seconds"],
                    has_video=bool(r["has_video"]),
                    is_published=r["is_published"],
                    created_by=r["created_by"],
                    created_at=r["created_at"],
                )
                for r in rows
            ]

    async def create_microcontent(
        self,
        tenant_id: uuid.UUID,
        creator_id: uuid.UUID,
        payload: MicrocontentCreateRequest,
        user_role: str = "teacher",
    ) -> MicrocontentDetailResponse:
        """Create microcontent after verifying KC ownership, structured text, and optional video URL."""
        async with self.pool.acquire() as conn:
            kc_row = await self._resolve_kc_with_auth(
                conn=conn,
                tenant_id=tenant_id,
                user_id=creator_id,
                user_role=user_role,
                kc_id=payload.knowledge_component_id,
            )

            new_id = uuid.uuid4()
            now = datetime.now(UTC)
            body_json = json.dumps(payload.content_body)

            await conn.execute(
                """
                INSERT INTO microcontents (
                    id, tenant_id, knowledge_component_id, title, content_type,
                    content_body, estimated_duration_seconds, created_by, is_published, created_at
                ) VALUES (
                    $1, $2, $3, $4, $5::content_type_enum,
                    $6::jsonb, $7, $8, $9, $10
                )
                """,
                new_id,
                tenant_id,
                payload.knowledge_component_id,
                payload.title,
                payload.content_type,
                body_json,
                payload.estimated_duration_seconds,
                creator_id,
                payload.is_published,
                now,
            )

            return MicrocontentDetailResponse(
                id=new_id,
                tenant_id=tenant_id,
                knowledge_component_id=payload.knowledge_component_id,
                knowledge_component_name=kc_row["kc_name"],
                unit_id=kc_row["unit_id"],
                unit_title=kc_row["unit_title"],
                course_id=kc_row["course_id"],
                course_name=kc_row["course_name"],
                title=payload.title,
                content_type=payload.content_type,
                content_body=payload.content_body,
                video_embed=_build_video_embed(payload.content_body),
                estimated_duration_seconds=payload.estimated_duration_seconds,
                is_published=payload.is_published,
                created_at=now,
            )

    async def update_microcontent(
        self,
        tenant_id: uuid.UUID,
        microcontent_id: uuid.UUID,
        payload: MicrocontentUpdateRequest,
        *,
        user_id: uuid.UUID,
        user_role: str = "teacher",
    ) -> MicrocontentDetailResponse:
        """Update authored microcontent after validating ownership, structured text, and optional video URL."""
        async with self.pool.acquire() as conn:
            existing = await conn.fetchrow(
                """
                SELECT m.*, u.course_id AS course_id
                FROM microcontents m
                JOIN knowledge_components kc ON m.knowledge_component_id = kc.id
                LEFT JOIN units u ON kc.unit_id = u.id
                WHERE m.id = $1 AND m.tenant_id = $2
                """,
                microcontent_id,
                tenant_id,
            )
            if not existing:
                raise KeyError(f"Microcontent {microcontent_id} not found.")

            if user_role == "teacher":
                has_access = await self._is_teacher_assigned_to_course(
                    conn, tenant_id, user_id, existing["course_id"]
                )
                if not has_access:
                    raise PermissionError(
                        "No tienes permiso para editar microcontenidos de cursos no asignados."
                    )

            target_kc_id = (
                payload.knowledge_component_id
                if payload.knowledge_component_id is not None
                else existing["knowledge_component_id"]
            )
            if payload.knowledge_component_id is not None:
                await self._resolve_kc_with_auth(
                    conn=conn,
                    tenant_id=tenant_id,
                    user_id=user_id,
                    user_role=user_role,
                    kc_id=payload.knowledge_component_id,
                )

            title = payload.title if payload.title is not None else existing["title"]
            ctype = payload.content_type if payload.content_type is not None else existing["content_type"]
            duration = (
                payload.estimated_duration_seconds
                if payload.estimated_duration_seconds is not None
                else existing["estimated_duration_seconds"]
            )
            next_published = (
                payload.is_published
                if payload.is_published is not None
                else existing["is_published"]
            )

            existing_body = _decode_content_body(existing["content_body"])
            raw_next_body = (
                dict(payload.content_body)
                if payload.content_body is not None
                else existing_body
            )
            normalized_body = normalize_content_body_with_video(
                raw_next_body,
                video_url=payload.video_url,
                video_duration_seconds=payload.video_duration_seconds,
            )
            if next_published and len(title.strip()) < 3:
                raise ValueError("El título debe tener al menos 3 caracteres antes de publicar.")

            body_json = json.dumps(normalized_body)

            await conn.execute(
                """
                UPDATE microcontents
                SET knowledge_component_id = $1,
                    title = $2,
                    content_type = $3::content_type_enum,
                    content_body = $4::jsonb,
                    estimated_duration_seconds = $5,
                    is_published = $6
                WHERE id = $7 AND tenant_id = $8
                """,
                target_kc_id,
                title,
                ctype,
                body_json,
                duration,
                next_published,
                microcontent_id,
                tenant_id,
            )

            return await self.get_microcontent_by_id(
                tenant_id=tenant_id,
                microcontent_id=microcontent_id,
                user_role=user_role,
                user_id=user_id,
            )

    async def publish_microcontent(
        self,
        tenant_id: uuid.UUID,
        microcontent_id: uuid.UUID,
        *,
        user_id: uuid.UUID,
        user_role: str = "teacher",
    ) -> MicrocontentDetailResponse:
        """Validate publication invariants and publish microcontent to enrolled students."""
        async with self.pool.acquire() as conn:
            existing = await conn.fetchrow(
                """
                SELECT m.*, kc.is_active AS kc_is_active, u.course_id AS course_id
                FROM microcontents m
                JOIN knowledge_components kc ON m.knowledge_component_id = kc.id
                LEFT JOIN units u ON kc.unit_id = u.id
                WHERE m.id = $1 AND m.tenant_id = $2
                """,
                microcontent_id,
                tenant_id,
            )
            if not existing:
                raise KeyError(f"Microcontent {microcontent_id} not found.")

            if user_role == "teacher":
                has_access = await self._is_teacher_assigned_to_course(
                    conn, tenant_id, user_id, existing["course_id"]
                )
                if not has_access:
                    raise PermissionError(
                        "No tienes permiso para publicar microcontenidos de cursos no asignados."
                    )

            title = (existing["title"] or "").strip()
            if len(title) < 3:
                raise ValueError("El microcontenido requiere un título válido antes de publicarse.")
            if not existing["kc_is_active"]:
                raise ValueError("El componente de conocimiento asociado no está activo.")
            if (existing["estimated_duration_seconds"] or 0) <= 0:
                raise ValueError("La duración estimada debe ser mayor a 0 segundos.")

            body_dict = _decode_content_body(existing["content_body"])
            ensure_has_structured_text(body_dict)
            normalized_body = normalize_content_body_with_video(body_dict)

            await conn.execute(
                """
                UPDATE microcontents
                SET is_published = true,
                    content_body = $1::jsonb
                WHERE id = $2 AND tenant_id = $3
                """,
                json.dumps(normalized_body),
                microcontent_id,
                tenant_id,
            )

            return await self.get_microcontent_by_id(
                tenant_id=tenant_id,
                microcontent_id=microcontent_id,
                user_role=user_role,
                user_id=user_id,
            )
