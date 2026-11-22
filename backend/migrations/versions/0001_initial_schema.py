"""Initial schema: every table of Shared contracts section 7 (v1).

Revision ID: 0001
Revises:
Create Date: 2026-11-21

Owner: Yosr (DBA). Never edit this file once it is on main; add 000N_<name>.py.

Requirements enforced by the database (each has a test in tests/db/):
  REQ-4   users: one account per email (citext unique)
  REQ-34  skills / team_roles: unique name_key (lower-case, trimmed)
  REQ-31  class_list_entries: unique (project_id, email), case-insensitive;
          email must be @std.medipol.edu.tr
  REQ-2   users: role matches the exact email domain (student / instructor)
  REQ-23  teammate_requests: one pending/accepted request per unordered pair
  REQ-22  teammate_requests: no resend in the same direction unless withdrawn
  REQ-59  team_members: unique (configuration_id, entry_id)
  GT 5b   generation_runs: one running run per project
  REQ-36  projects: 1 <= min_team_size <= max_team_size
          teammate_requests: sender_id <> receiver_id
          team_configurations: one draft-or-published row per project
  REQ-12  profile_versions are immutable (trigger blocks UPDATE and DELETE)
  SEC-6   auth_tokens.token_hash must be a SHA-256 hex digest (no plain token)
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql as pg

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

UUID = pg.UUID(as_uuid=True)
TS = sa.DateTime(timezone=True)
NOW = sa.text("now()")
GEN_UUID = sa.text("gen_random_uuid()")


def _id() -> sa.Column:
    return sa.Column("id", UUID, primary_key=True, server_default=GEN_UUID)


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
# Decision D3: Monday-Sunday, 08:00-22:00 -> slot = day*24 + hour,
# day 0..6, hour 8..21 (values 8..165).
SLOTS_VALID = (
    "jsonb_typeof(slots) = 'array' AND NOT jsonb_path_exists(slots, "
    "'$[*] ? (@.type() != \"number\" || @ < 8 || @ > 165 || @ % 24 < 8 || @ % 24 > 21)')"
)
DEFAULT_IMPORTANCE = (
    '\'{"requiredSkills": "normal", "experience": "normal", '
    '"preferredRoles": "normal", "sharedHours": "normal"}\'::jsonb'
)


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS citext")

    # ---------------------------------------------------------------- accounts
    op.create_table(
        "users",
        _id(),
        sa.Column("email", pg.CITEXT(), nullable=False),
        sa.Column("password_hash", sa.Text(), nullable=False),
        sa.Column("full_name", sa.Text(), nullable=False),
        sa.Column("role", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="pending"),
        sa.Column("language", sa.Text(), nullable=False, server_default="en"),
        sa.UniqueConstraint("email", name="uq_users_email"),
        sa.CheckConstraint(_in("role", "student", "instructor"), name="ck_users_role"),
        sa.CheckConstraint(_in("status", "pending", "active"), name="ck_users_status"),
        sa.CheckConstraint(_in("language", "en", "tr"), name="ck_users_language"),
        sa.CheckConstraint(ROLE_MATCHES_DOMAIN, name="ck_users_role_matches_domain"),
    )

    op.create_table(
        "auth_tokens",
        _id(),
        sa.Column(
            "user_id",
            UUID,
            sa.ForeignKey("users.id", ondelete="RESTRICT", name="fk_auth_tokens_user_id_users"),
            nullable=False,
        ),
        sa.Column("purpose", sa.Text(), nullable=False),
        sa.Column("token_hash", sa.Text(), nullable=False),
        sa.Column("expires_at", TS, nullable=False),
        sa.Column("used_at", TS, nullable=True),
        sa.UniqueConstraint("token_hash", name="uq_auth_tokens_token_hash"),
        sa.CheckConstraint(_in("purpose", "verify", "reset"), name="ck_auth_tokens_purpose"),
        sa.CheckConstraint(
            "token_hash ~ '^[0-9a-f]{64}$'", name="ck_auth_tokens_token_hash_sha256"
        ),
    )
    op.create_index("ix_auth_tokens_user_id", "auth_tokens", ["user_id"])

    # ---------------------------------------------------------- shared lists
    for table in ("skills", "team_roles"):
        op.create_table(
            table,
            _id(),
            sa.Column("name", sa.Text(), nullable=False),
            sa.Column(
                "name_key",
                sa.Text(),
                sa.Computed("lower(regexp_replace(btrim(name), '\\s+', ' ', 'g'))", persisted=True),
                nullable=False,
            ),
            sa.UniqueConstraint("name_key", name=f"uq_{table}_name_key"),
            sa.CheckConstraint("btrim(name) <> ''", name=f"ck_{table}_name_not_blank"),
        )

    # ---------------------------------------------------------------- profiles
    op.create_table(
        "profiles",
        _id(),
        sa.Column(
            "student_id",
            UUID,
            sa.ForeignKey("users.id", ondelete="RESTRICT", name="fk_profiles_student_id_users"),
            nullable=False,
        ),
        sa.Column("current_version_id", UUID, nullable=True),
        sa.Column("updated_at", TS, nullable=False, server_default=NOW),
        sa.UniqueConstraint("student_id", name="uq_profiles_student_id"),
    )

    op.create_table(
        "profile_versions",
        _id(),
        sa.Column(
            "profile_id",
            UUID,
            sa.ForeignKey(
                "profiles.id", ondelete="RESTRICT", name="fk_profile_versions_profile_id_profiles"
            ),
            nullable=False,
        ),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("saved_at", TS, nullable=False, server_default=NOW),
        sa.Column("has_experience", sa.Boolean(), nullable=True),
        sa.Column("working_preferences", sa.Text(), nullable=True),
        sa.Column("skills", pg.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("role_ids", pg.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("slots", pg.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("is_complete", sa.Boolean(), nullable=False),
        sa.UniqueConstraint(
            "profile_id", "version_no", name="uq_profile_versions_profile_id_version_no"
        ),
        # Target of the composite FK from profiles: the current version must be one of its own.
        sa.UniqueConstraint("id", "profile_id", name="uq_profile_versions_id_profile_id"),
        sa.CheckConstraint("version_no >= 1", name="ck_profile_versions_version_no_positive"),
        sa.CheckConstraint(
            "jsonb_typeof(skills) = 'array'", name="ck_profile_versions_skills_array"
        ),
        sa.CheckConstraint(
            "jsonb_typeof(role_ids) = 'array'", name="ck_profile_versions_role_ids_array"
        ),
        sa.CheckConstraint(SLOTS_VALID, name="ck_profile_versions_slots_valid"),
    )
    op.create_index(
        "ix_profile_versions_profile_id_saved_at",
        "profile_versions",
        ["profile_id", sa.text("saved_at DESC")],
    )
    op.create_foreign_key(
        "fk_profiles_current_version_id_profile_versions",
        "profiles",
        "profile_versions",
        ["current_version_id", "id"],
        ["id", "profile_id"],
        ondelete="RESTRICT",
    )

    # profile_versions are immutable (contract section 7; REQ-12, REQ-13).
    op.execute(
        """
        CREATE FUNCTION profile_versions_immutable() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'profile_versions rows are immutable (% blocked)', TG_OP
                USING ERRCODE = 'restrict_violation';
        END;
        $$;
        """
    )
    op.execute(
        "CREATE TRIGGER trg_profile_versions_immutable BEFORE UPDATE OR DELETE ON profile_versions "
        "FOR EACH ROW EXECUTE FUNCTION profile_versions_immutable()"
    )

    # ---------------------------------------------------------------- projects
    op.create_table(
        "projects",
        _id(),
        sa.Column(
            "instructor_id",
            UUID,
            sa.ForeignKey("users.id", ondelete="RESTRICT", name="fk_projects_instructor_id_users"),
            nullable=False,
        ),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("course_name", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("min_team_size", sa.Integer(), nullable=False),
        sa.Column("max_team_size", sa.Integer(), nullable=False),
        sa.Column("experience_required", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("min_shared_hours", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("requests_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("max_links", sa.Integer(), nullable=True),
        sa.Column("lock_at", TS, nullable=False),
        sa.Column("locked_at", TS, nullable=True),
        sa.Column("published_at", TS, nullable=True),
        sa.Column(
            "importance", pg.JSONB(), nullable=False, server_default=sa.text(DEFAULT_IMPORTANCE)
        ),
        sa.Column("created_at", TS, nullable=False, server_default=NOW),
        sa.CheckConstraint(
            "min_team_size >= 1 AND min_team_size <= max_team_size",
            name="ck_projects_team_size_range",
        ),
        sa.CheckConstraint(
            "min_shared_hours >= 0", name="ck_projects_min_shared_hours_nonnegative"
        ),
        sa.CheckConstraint(
            "max_links IS NULL OR max_links >= 1", name="ck_projects_max_links_positive"
        ),
        sa.CheckConstraint(
            "NOT requests_enabled OR max_links IS NOT NULL",
            name="ck_projects_requests_need_max_links",
        ),
        sa.CheckConstraint(
            "published_at IS NULL OR locked_at IS NOT NULL", name="ck_projects_published_after_lock"
        ),
        sa.CheckConstraint(
            "jsonb_typeof(importance) = 'object'", name="ck_projects_importance_object"
        ),
    )
    op.create_index("ix_projects_instructor_id", "projects", ["instructor_id"])
    op.create_index(
        "ix_projects_lock_at_unlocked",
        "projects",
        ["lock_at"],
        postgresql_where=sa.text("locked_at IS NULL"),
    )

    op.create_table(
        "project_skill_reqs",
        sa.Column(
            "project_id",
            UUID,
            sa.ForeignKey(
                "projects.id", ondelete="CASCADE", name="fk_project_skill_reqs_project_id_projects"
            ),
            primary_key=True,
        ),
        sa.Column(
            "skill_id",
            UUID,
            sa.ForeignKey(
                "skills.id", ondelete="RESTRICT", name="fk_project_skill_reqs_skill_id_skills"
            ),
            primary_key=True,
        ),
        sa.Column("min_level", sa.Text(), nullable=False),
        sa.Column("members_needed", sa.Integer(), nullable=False),
        sa.CheckConstraint(_in("min_level", *LEVELS), name="ck_project_skill_reqs_min_level"),
        sa.CheckConstraint(
            "members_needed >= 1", name="ck_project_skill_reqs_members_needed_positive"
        ),
    )
    op.create_table(
        "project_role_reqs",
        sa.Column(
            "project_id",
            UUID,
            sa.ForeignKey(
                "projects.id", ondelete="CASCADE", name="fk_project_role_reqs_project_id_projects"
            ),
            primary_key=True,
        ),
        sa.Column(
            "team_role_id",
            UUID,
            sa.ForeignKey(
                "team_roles.id",
                ondelete="RESTRICT",
                name="fk_project_role_reqs_team_role_id_team_roles",
            ),
            primary_key=True,
        ),
        sa.Column("members_needed", sa.Integer(), nullable=False),
        sa.CheckConstraint(
            "members_needed >= 1", name="ck_project_role_reqs_members_needed_positive"
        ),
    )

    op.create_table(
        "class_list_entries",
        _id(),
        sa.Column(
            "project_id",
            UUID,
            sa.ForeignKey(
                "projects.id", ondelete="CASCADE", name="fk_class_list_entries_project_id_projects"
            ),
            nullable=False,
        ),
        sa.Column("email", pg.CITEXT(), nullable=False),
        sa.Column(
            "student_id",
            UUID,
            sa.ForeignKey(
                "users.id", ondelete="RESTRICT", name="fk_class_list_entries_student_id_users"
            ),
            nullable=True,
        ),
        sa.Column("added_at", TS, nullable=False, server_default=NOW),
        sa.UniqueConstraint("project_id", "email", name="uq_class_list_entries_project_id_email"),
        sa.CheckConstraint(STUDENT_EMAIL, name="ck_class_list_entries_student_email"),
    )
    op.create_index("ix_class_list_entries_email", "class_list_entries", ["email"])
    op.create_index("ix_class_list_entries_student_id", "class_list_entries", ["student_id"])

    op.create_table(
        "profile_snapshots",
        sa.Column(
            "entry_id",
            UUID,
            sa.ForeignKey(
                "class_list_entries.id",
                ondelete="CASCADE",
                name="fk_profile_snapshots_entry_id_class_list_entries",
            ),
            primary_key=True,
        ),
        sa.Column(
            "profile_version_id",
            UUID,
            sa.ForeignKey(
                "profile_versions.id",
                ondelete="RESTRICT",
                name="fk_profile_snapshots_profile_version_id_profile_versions",
            ),
            nullable=True,
        ),
        sa.Column("taken_at", TS, nullable=False),
        sa.Column("is_complete", sa.Boolean(), nullable=False),
        sa.CheckConstraint(
            "profile_version_id IS NOT NULL OR NOT is_complete",
            name="ck_profile_snapshots_complete_needs_version",
        ),
    )
    op.create_index(
        "ix_profile_snapshots_profile_version_id", "profile_snapshots", ["profile_version_id"]
    )

    # ------------------------------------------------------- teammate requests
    op.create_table(
        "teammate_requests",
        _id(),
        sa.Column(
            "project_id",
            UUID,
            sa.ForeignKey(
                "projects.id", ondelete="CASCADE", name="fk_teammate_requests_project_id_projects"
            ),
            nullable=False,
        ),
        sa.Column(
            "sender_id",
            UUID,
            sa.ForeignKey(
                "users.id", ondelete="RESTRICT", name="fk_teammate_requests_sender_id_users"
            ),
            nullable=False,
        ),
        sa.Column(
            "receiver_id",
            UUID,
            sa.ForeignKey(
                "users.id", ondelete="RESTRICT", name="fk_teammate_requests_receiver_id_users"
            ),
            nullable=False,
        ),
        sa.Column("status", sa.Text(), nullable=False, server_default="pending"),
        sa.Column("created_at", TS, nullable=False, server_default=NOW),
        sa.Column("answered_at", TS, nullable=True),
        sa.CheckConstraint(_in("status", *REQUEST_STATUSES), name="ck_teammate_requests_status"),
        sa.CheckConstraint("sender_id <> receiver_id", name="ck_teammate_requests_not_self"),
        sa.CheckConstraint(
            "(status = 'pending') = (answered_at IS NULL)",
            name="ck_teammate_requests_answered_at_matches_status",
        ),
    )
    op.execute(
        "CREATE UNIQUE INDEX uq_teammate_requests_open_pair ON teammate_requests "
        "(project_id, LEAST(sender_id, receiver_id), GREATEST(sender_id, receiver_id)) "
        "WHERE status IN ('pending', 'accepted')"
    )
    # REQ-22: no resend in the same direction after declined/cancelled/expired (or while open);
    # the reverse direction is a different row, and after an instructor withdrawal
    # a new request is allowed.
    op.create_index(
        "uq_teammate_requests_no_resend",
        "teammate_requests",
        ["project_id", "sender_id", "receiver_id"],
        unique=True,
        postgresql_where=sa.text("status <> 'withdrawn'"),
    )
    op.create_index(
        "ix_teammate_requests_project_id_sender_id",
        "teammate_requests",
        ["project_id", "sender_id"],
    )
    op.create_index(
        "ix_teammate_requests_project_id_receiver_id",
        "teammate_requests",
        ["project_id", "receiver_id"],
    )

    # ------------------------------------------------------ teams and runs
    op.create_table(
        "team_configurations",
        _id(),
        sa.Column(
            "project_id",
            UUID,
            sa.ForeignKey(
                "projects.id", ondelete="CASCADE", name="fk_team_configurations_project_id_projects"
            ),
            nullable=False,
        ),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", TS, nullable=False, server_default=NOW),
        sa.CheckConstraint(
            _in("kind", "draft", "alternative", "published"), name="ck_team_configurations_kind"
        ),
        sa.CheckConstraint("revision >= 1", name="ck_team_configurations_revision_positive"),
    )
    op.create_index(
        "uq_team_configurations_one_current",
        "team_configurations",
        ["project_id"],
        unique=True,
        postgresql_where=sa.text("kind IN ('draft', 'published')"),
    )
    op.create_index("ix_team_configurations_project_id", "team_configurations", ["project_id"])

    op.create_table(
        "teams",
        _id(),
        sa.Column(
            "configuration_id",
            UUID,
            sa.ForeignKey(
                "team_configurations.id",
                ondelete="CASCADE",
                name="fk_teams_configuration_id_team_configurations",
            ),
            nullable=False,
        ),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.UniqueConstraint("configuration_id", "number", name="uq_teams_configuration_id_number"),
        sa.UniqueConstraint("id", "configuration_id", name="uq_teams_id_configuration_id"),
        sa.CheckConstraint("number >= 1", name="ck_teams_number_positive"),
    )

    op.create_table(
        "team_members",
        sa.Column("configuration_id", UUID, primary_key=True),
        sa.Column("team_id", UUID, nullable=False),
        sa.Column(
            "entry_id",
            UUID,
            sa.ForeignKey(
                "class_list_entries.id",
                ondelete="CASCADE",
                name="fk_team_members_entry_id_class_list_entries",
            ),
            primary_key=True,
        ),
        # The team must belong to the same configuration as the row.
        sa.ForeignKeyConstraint(
            ["team_id", "configuration_id"],
            ["teams.id", "teams.configuration_id"],
            ondelete="CASCADE",
            name="fk_team_members_team_id_teams",
        ),
    )
    op.create_index("ix_team_members_team_id", "team_members", ["team_id"])
    op.create_index("ix_team_members_entry_id", "team_members", ["entry_id"])

    op.create_table(
        "generation_runs",
        _id(),
        sa.Column(
            "project_id",
            UUID,
            sa.ForeignKey(
                "projects.id", ondelete="CASCADE", name="fk_generation_runs_project_id_projects"
            ),
            nullable=False,
        ),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="running"),
        sa.Column("error_code", sa.Text(), nullable=True),
        sa.Column("started_at", TS, nullable=False, server_default=NOW),
        sa.Column("finished_at", TS, nullable=True),
        sa.CheckConstraint(_in("kind", "generate", "alternatives"), name="ck_generation_runs_kind"),
        sa.CheckConstraint(
            _in("status", "running", "succeeded", "failed"), name="ck_generation_runs_status"
        ),
        sa.CheckConstraint(
            "(status = 'running') = (finished_at IS NULL)",
            name="ck_generation_runs_finished_at_matches_status",
        ),
    )
    op.create_index(
        "uq_generation_runs_one_running",
        "generation_runs",
        ["project_id"],
        unique=True,
        postgresql_where=sa.text("status = 'running'"),
    )
    op.create_index("ix_generation_runs_project_id", "generation_runs", ["project_id"])

    # ------------------------------------------------------ notifications etc.
    op.create_table(
        "notifications",
        _id(),
        sa.Column(
            "user_id",
            UUID,
            sa.ForeignKey("users.id", ondelete="RESTRICT", name="fk_notifications_user_id_users"),
            nullable=False,
        ),
        sa.Column("type", sa.Text(), nullable=False),
        sa.Column(
            "project_id",
            UUID,
            sa.ForeignKey(
                "projects.id", ondelete="CASCADE", name="fk_notifications_project_id_projects"
            ),
            nullable=True,
        ),
        sa.Column("payload", pg.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("created_at", TS, nullable=False, server_default=NOW),
        sa.Column("read_at", TS, nullable=True),
        sa.CheckConstraint(_in("type", *NOTIFICATION_TYPES), name="ck_notifications_type"),
    )
    op.create_index("ix_notifications_user_id_read_at", "notifications", ["user_id", "read_at"])
    op.create_index("ix_notifications_project_id", "notifications", ["project_id"])

    op.create_table(
        "idempotency_keys",
        sa.Column("key", UUID, primary_key=True),
        sa.Column(
            "user_id",
            UUID,
            sa.ForeignKey(
                "users.id", ondelete="RESTRICT", name="fk_idempotency_keys_user_id_users"
            ),
            primary_key=True,
        ),
        sa.Column("response", pg.JSONB(), nullable=False),
        sa.Column("created_at", TS, nullable=False, server_default=NOW),
    )
    op.create_index("ix_idempotency_keys_created_at", "idempotency_keys", ["created_at"])


def downgrade() -> None:
    for table in (
        "idempotency_keys",
        "notifications",
        "generation_runs",
        "team_members",
        "teams",
        "team_configurations",
        "teammate_requests",
        "profile_snapshots",
        "class_list_entries",
        "project_role_reqs",
        "project_skill_reqs",
        "projects",
    ):
        op.drop_table(table)
    op.drop_constraint(
        "fk_profiles_current_version_id_profile_versions", "profiles", type_="foreignkey"
    )
    op.drop_table("profile_versions")
    op.execute("DROP FUNCTION profile_versions_immutable()")
    for table in ("profiles", "team_roles", "skills", "auth_tokens", "users"):
        op.drop_table(table)
    op.execute("DROP EXTENSION IF EXISTS citext")
