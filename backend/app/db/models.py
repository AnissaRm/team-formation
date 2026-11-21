"""SQLAlchemy 2 models for Shared contracts section 7 (schema v1, migration 0001).

Owner: Yosr (DBA). Only repositories in app/db/repositories/ import these.
The migration in migrations/versions/0001_initial_schema.py is the source of truth
for the database; `alembic check` must report no differences against these models.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Computed,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    MetaData,
    Text,
    UniqueConstraint,
    false,
    func,
    literal_column,
    text,
)
from sqlalchemy.dialects.postgresql import CITEXT, JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

GEN_UUID = text("gen_random_uuid()")
TS = DateTime(timezone=True)


class Base(DeclarativeBase):
    metadata = MetaData()


def _pk() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, server_default=GEN_UUID)


def _in(column: str, *values: str) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


NOTIFICATION_TYPES = (
    "added_to_project",
    "lock_date_changed",
    "request_received",
    "request_accepted",
    "request_declined",
    "request_cancelled",
    "request_expired",
    "request_withdrawn",
    "teams_published",
    "team_changed",
)
# REQ-2: the role comes from the exact domain after "@" (case-insensitive).
# REQ-31: only student addresses go on a class list.
STUDENT_EMAIL = r"email::text ~* '^[^@]+@std\.medipol\.edu\.tr$'"
INSTRUCTOR_EMAIL = r"email::text ~* '^[^@]+@medipol\.edu\.tr$'"
ROLE_MATCHES_DOMAIN = (
    f"(role = 'student' AND {STUDENT_EMAIL}) OR (role = 'instructor' AND {INSTRUCTOR_EMAIL})"
)
REQUEST_STATUSES = ("pending", "accepted", "declined", "cancelled", "expired", "withdrawn")
LEVELS = ("beginner", "intermediate", "advanced")
SLOTS_VALID = (
    "jsonb_typeof(slots) = 'array' AND NOT jsonb_path_exists(slots, "
    "'$[*] ? (@.type() != \"number\" || @ < 8 || @ > 165 || @ % 24 < 8 || @ % 24 > 21)')"
)
DEFAULT_IMPORTANCE = (
    '\'{"requiredSkills": "normal", "experience": "normal", '
    '"preferredRoles": "normal", "sharedHours": "normal"}\'::jsonb'
)
NAME_KEY = "lower(regexp_replace(btrim(name), '\\s+', ' ', 'g'))"


# ---------------------------------------------------------------- accounts
class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        UniqueConstraint("email", name="uq_users_email"),
        CheckConstraint(_in("role", "student", "instructor"), name="ck_users_role"),
        CheckConstraint(_in("status", "pending", "active"), name="ck_users_status"),
        CheckConstraint(_in("language", "en", "tr"), name="ck_users_language"),
        CheckConstraint(ROLE_MATCHES_DOMAIN, name="ck_users_role_matches_domain"),
    )

    id: Mapped[uuid.UUID] = _pk()
    email: Mapped[str] = mapped_column(CITEXT())
    password_hash: Mapped[str] = mapped_column(Text)
    full_name: Mapped[str] = mapped_column(Text)
    role: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, server_default="pending")
    language: Mapped[str] = mapped_column(Text, server_default="en")


class AuthToken(Base):
    __tablename__ = "auth_tokens"
    __table_args__ = (
        UniqueConstraint("token_hash", name="uq_auth_tokens_token_hash"),
        CheckConstraint(_in("purpose", "verify", "reset"), name="ck_auth_tokens_purpose"),
        CheckConstraint("token_hash ~ '^[0-9a-f]{64}$'", name="ck_auth_tokens_token_hash_sha256"),
        Index("ix_auth_tokens_user_id", "user_id"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT", name="fk_auth_tokens_user_id_users")
    )
    purpose: Mapped[str] = mapped_column(Text)
    token_hash: Mapped[str] = mapped_column(Text)  # SHA-256 hex of the token; never the token
    expires_at: Mapped[datetime] = mapped_column(TS)
    used_at: Mapped[datetime | None] = mapped_column(TS)


# ---------------------------------------------------------- shared lists
class Skill(Base):
    __tablename__ = "skills"
    __table_args__ = (
        UniqueConstraint("name_key", name="uq_skills_name_key"),
        CheckConstraint("btrim(name) <> ''", name="ck_skills_name_not_blank"),
    )

    id: Mapped[uuid.UUID] = _pk()
    name: Mapped[str] = mapped_column(Text)
    name_key: Mapped[str] = mapped_column(Text, Computed(NAME_KEY, persisted=True))


class TeamRole(Base):
    __tablename__ = "team_roles"
    __table_args__ = (
        UniqueConstraint("name_key", name="uq_team_roles_name_key"),
        CheckConstraint("btrim(name) <> ''", name="ck_team_roles_name_not_blank"),
    )

    id: Mapped[uuid.UUID] = _pk()
    name: Mapped[str] = mapped_column(Text)
    name_key: Mapped[str] = mapped_column(Text, Computed(NAME_KEY, persisted=True))


# ---------------------------------------------------------------- profiles
class Profile(Base):
    __tablename__ = "profiles"
    __table_args__ = (
        UniqueConstraint("student_id", name="uq_profiles_student_id"),
        ForeignKeyConstraint(
            ["current_version_id", "id"],
            ["profile_versions.id", "profile_versions.profile_id"],
            name="fk_profiles_current_version_id_profile_versions",
            use_alter=True,
            ondelete="RESTRICT",
        ),
    )

    id: Mapped[uuid.UUID] = _pk()
    student_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT", name="fk_profiles_student_id_users")
    )
    current_version_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    updated_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())


class ProfileVersion(Base):
    """Immutable: a database trigger rejects UPDATE and DELETE."""

    __tablename__ = "profile_versions"
    __table_args__ = (
        UniqueConstraint(
            "profile_id", "version_no", name="uq_profile_versions_profile_id_version_no"
        ),
        UniqueConstraint("id", "profile_id", name="uq_profile_versions_id_profile_id"),
        CheckConstraint("version_no >= 1", name="ck_profile_versions_version_no_positive"),
        CheckConstraint("jsonb_typeof(skills) = 'array'", name="ck_profile_versions_skills_array"),
        CheckConstraint(
            "jsonb_typeof(role_ids) = 'array'", name="ck_profile_versions_role_ids_array"
        ),
        CheckConstraint(SLOTS_VALID, name="ck_profile_versions_slots_valid"),
        Index(
            "ix_profile_versions_profile_id_saved_at", "profile_id", literal_column("saved_at DESC")
        ),
    )

    id: Mapped[uuid.UUID] = _pk()
    profile_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey(
            "profiles.id", ondelete="RESTRICT", name="fk_profile_versions_profile_id_profiles"
        )
    )
    version_no: Mapped[int] = mapped_column(Integer)
    saved_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())
    has_experience: Mapped[bool | None] = mapped_column(Boolean)
    working_preferences: Mapped[str | None] = mapped_column(Text)
    skills: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    role_ids: Mapped[list[str]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    slots: Mapped[list[int]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    is_complete: Mapped[bool] = mapped_column(Boolean)


# ---------------------------------------------------------------- projects
class Project(Base):
    """state is derived (contract section 7), never stored."""

    __tablename__ = "projects"
    __table_args__ = (
        CheckConstraint(
            "min_team_size >= 1 AND min_team_size <= max_team_size",
            name="ck_projects_team_size_range",
        ),
        CheckConstraint("min_shared_hours >= 0", name="ck_projects_min_shared_hours_nonnegative"),
        CheckConstraint(
            "max_links IS NULL OR max_links >= 1", name="ck_projects_max_links_positive"
        ),
        CheckConstraint(
            "NOT requests_enabled OR max_links IS NOT NULL",
            name="ck_projects_requests_need_max_links",
        ),
        CheckConstraint(
            "published_at IS NULL OR locked_at IS NOT NULL", name="ck_projects_published_after_lock"
        ),
        CheckConstraint(
            "jsonb_typeof(importance) = 'object'", name="ck_projects_importance_object"
        ),
        Index("ix_projects_instructor_id", "instructor_id"),
        Index(
            "ix_projects_lock_at_unlocked", "lock_at", postgresql_where=text("locked_at IS NULL")
        ),
    )

    id: Mapped[uuid.UUID] = _pk()
    instructor_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT", name="fk_projects_instructor_id_users")
    )
    title: Mapped[str] = mapped_column(Text)
    course_name: Mapped[str] = mapped_column(Text)
    description: Mapped[str | None] = mapped_column(Text)
    min_team_size: Mapped[int] = mapped_column(Integer)
    max_team_size: Mapped[int] = mapped_column(Integer)
    experience_required: Mapped[bool] = mapped_column(Boolean, server_default=false())
    min_shared_hours: Mapped[int] = mapped_column(Integer, server_default="0")
    requests_enabled: Mapped[bool] = mapped_column(Boolean, server_default=false())
    max_links: Mapped[int | None] = mapped_column(Integer)
    lock_at: Mapped[datetime] = mapped_column(TS)
    locked_at: Mapped[datetime | None] = mapped_column(TS)
    published_at: Mapped[datetime | None] = mapped_column(TS)
    importance: Mapped[dict[str, str]] = mapped_column(
        JSONB, server_default=text(DEFAULT_IMPORTANCE)
    )
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())


class ProjectSkillReq(Base):
    __tablename__ = "project_skill_reqs"
    __table_args__ = (
        CheckConstraint(_in("min_level", *LEVELS), name="ck_project_skill_reqs_min_level"),
        CheckConstraint(
            "members_needed >= 1", name="ck_project_skill_reqs_members_needed_positive"
        ),
    )

    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey(
            "projects.id", ondelete="CASCADE", name="fk_project_skill_reqs_project_id_projects"
        ),
        primary_key=True,
    )
    skill_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("skills.id", ondelete="RESTRICT", name="fk_project_skill_reqs_skill_id_skills"),
        primary_key=True,
    )
    min_level: Mapped[str] = mapped_column(Text)
    members_needed: Mapped[int] = mapped_column(Integer)


class ProjectRoleReq(Base):
    __tablename__ = "project_role_reqs"
    __table_args__ = (
        CheckConstraint("members_needed >= 1", name="ck_project_role_reqs_members_needed_positive"),
    )

    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey(
            "projects.id", ondelete="CASCADE", name="fk_project_role_reqs_project_id_projects"
        ),
        primary_key=True,
    )
    team_role_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey(
            "team_roles.id",
            ondelete="RESTRICT",
            name="fk_project_role_reqs_team_role_id_team_roles",
        ),
        primary_key=True,
    )
    members_needed: Mapped[int] = mapped_column(Integer)


class ClassListEntry(Base):
    __tablename__ = "class_list_entries"
    __table_args__ = (
        UniqueConstraint("project_id", "email", name="uq_class_list_entries_project_id_email"),
        CheckConstraint(STUDENT_EMAIL, name="ck_class_list_entries_student_email"),
        Index("ix_class_list_entries_email", "email"),
        Index("ix_class_list_entries_student_id", "student_id"),
    )

    id: Mapped[uuid.UUID] = _pk()
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey(
            "projects.id", ondelete="CASCADE", name="fk_class_list_entries_project_id_projects"
        )
    )
    email: Mapped[str] = mapped_column(CITEXT())
    student_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT", name="fk_class_list_entries_student_id_users")
    )
    added_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())


class ProfileSnapshot(Base):
    __tablename__ = "profile_snapshots"
    __table_args__ = (
        CheckConstraint(
            "profile_version_id IS NOT NULL OR NOT is_complete",
            name="ck_profile_snapshots_complete_needs_version",
        ),
        Index("ix_profile_snapshots_profile_version_id", "profile_version_id"),
    )

    entry_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey(
            "class_list_entries.id",
            ondelete="CASCADE",
            name="fk_profile_snapshots_entry_id_class_list_entries",
        ),
        primary_key=True,
    )
    profile_version_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey(
            "profile_versions.id",
            ondelete="RESTRICT",
            name="fk_profile_snapshots_profile_version_id_profile_versions",
        )
    )
    taken_at: Mapped[datetime] = mapped_column(TS)
    is_complete: Mapped[bool] = mapped_column(Boolean)


# ------------------------------------------------------- teammate requests
class TeammateRequest(Base):
    __tablename__ = "teammate_requests"
    __table_args__ = (
        CheckConstraint(_in("status", *REQUEST_STATUSES), name="ck_teammate_requests_status"),
        CheckConstraint("sender_id <> receiver_id", name="ck_teammate_requests_not_self"),
        CheckConstraint(
            "(status = 'pending') = (answered_at IS NULL)",
            name="ck_teammate_requests_answered_at_matches_status",
        ),
        Index(
            "uq_teammate_requests_open_pair",
            "project_id",
            func.least(literal_column("sender_id"), literal_column("receiver_id")),
            func.greatest(literal_column("sender_id"), literal_column("receiver_id")),
            unique=True,
            postgresql_where=text("status IN ('pending', 'accepted')"),
        ),
        # REQ-22: no resend in the same direction unless the earlier request was withdrawn.
        Index(
            "uq_teammate_requests_no_resend",
            "project_id",
            "sender_id",
            "receiver_id",
            unique=True,
            postgresql_where=text("status <> 'withdrawn'"),
        ),
        Index("ix_teammate_requests_project_id_sender_id", "project_id", "sender_id"),
        Index("ix_teammate_requests_project_id_receiver_id", "project_id", "receiver_id"),
    )

    id: Mapped[uuid.UUID] = _pk()
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey(
            "projects.id", ondelete="CASCADE", name="fk_teammate_requests_project_id_projects"
        )
    )
    sender_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT", name="fk_teammate_requests_sender_id_users")
    )
    receiver_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT", name="fk_teammate_requests_receiver_id_users")
    )
    status: Mapped[str] = mapped_column(Text, server_default="pending")
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())
    answered_at: Mapped[datetime | None] = mapped_column(TS)


# ------------------------------------------------------ teams and runs
class TeamConfiguration(Base):
    __tablename__ = "team_configurations"
    __table_args__ = (
        CheckConstraint(
            _in("kind", "draft", "alternative", "published"), name="ck_team_configurations_kind"
        ),
        CheckConstraint("revision >= 1", name="ck_team_configurations_revision_positive"),
        Index(
            "uq_team_configurations_one_current",
            "project_id",
            unique=True,
            postgresql_where=text("kind IN ('draft', 'published')"),
        ),
        Index("ix_team_configurations_project_id", "project_id"),
    )

    id: Mapped[uuid.UUID] = _pk()
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey(
            "projects.id", ondelete="CASCADE", name="fk_team_configurations_project_id_projects"
        )
    )
    kind: Mapped[str] = mapped_column(Text)
    revision: Mapped[int] = mapped_column(Integer, server_default="1")
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())


class Team(Base):
    __tablename__ = "teams"
    __table_args__ = (
        UniqueConstraint("configuration_id", "number", name="uq_teams_configuration_id_number"),
        UniqueConstraint("id", "configuration_id", name="uq_teams_id_configuration_id"),
        CheckConstraint("number >= 1", name="ck_teams_number_positive"),
    )

    id: Mapped[uuid.UUID] = _pk()
    configuration_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey(
            "team_configurations.id",
            ondelete="CASCADE",
            name="fk_teams_configuration_id_team_configurations",
        )
    )
    number: Mapped[int] = mapped_column(Integer)


class TeamMember(Base):
    __tablename__ = "team_members"
    __table_args__ = (
        ForeignKeyConstraint(
            ["team_id", "configuration_id"],
            ["teams.id", "teams.configuration_id"],
            ondelete="CASCADE",
            name="fk_team_members_team_id_teams",
        ),
        Index("ix_team_members_team_id", "team_id"),
        Index("ix_team_members_entry_id", "entry_id"),
    )

    # Primary key (configuration_id, entry_id) = REQ-59: one team per student per configuration.
    configuration_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    team_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    entry_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey(
            "class_list_entries.id",
            ondelete="CASCADE",
            name="fk_team_members_entry_id_class_list_entries",
        ),
        primary_key=True,
    )


class GenerationRun(Base):
    __tablename__ = "generation_runs"
    __table_args__ = (
        CheckConstraint(_in("kind", "generate", "alternatives"), name="ck_generation_runs_kind"),
        CheckConstraint(
            _in("status", "running", "succeeded", "failed"), name="ck_generation_runs_status"
        ),
        CheckConstraint(
            "(status = 'running') = (finished_at IS NULL)",
            name="ck_generation_runs_finished_at_matches_status",
        ),
        Index(
            "uq_generation_runs_one_running",
            "project_id",
            unique=True,
            postgresql_where=text("status = 'running'"),
        ),
        Index("ix_generation_runs_project_id", "project_id"),
    )

    id: Mapped[uuid.UUID] = _pk()
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE", name="fk_generation_runs_project_id_projects")
    )
    kind: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, server_default="running")
    error_code: Mapped[str | None] = mapped_column(Text)
    started_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())
    finished_at: Mapped[datetime | None] = mapped_column(TS)


# ------------------------------------------------------ notifications etc.
class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (
        CheckConstraint(_in("type", *NOTIFICATION_TYPES), name="ck_notifications_type"),
        Index("ix_notifications_user_id_read_at", "user_id", "read_at"),
        Index("ix_notifications_project_id", "project_id"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT", name="fk_notifications_user_id_users")
    )
    type: Mapped[str] = mapped_column(Text)
    project_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE", name="fk_notifications_project_id_projects")
    )
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())
    read_at: Mapped[datetime | None] = mapped_column(TS)


class IdempotencyKey(Base):
    """Rows older than 24 hours are deleted (contract section 7)."""

    __tablename__ = "idempotency_keys"
    __table_args__ = (Index("ix_idempotency_keys_created_at", "created_at"),)

    key: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT", name="fk_idempotency_keys_user_id_users"),
        primary_key=True,
    )
    response: Mapped[dict[str, Any]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())
