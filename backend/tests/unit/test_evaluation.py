"""REQ-46 boundaries and D5 incomplete-profile behavior. Owner: Liwa."""

import json
from copy import deepcopy
from dataclasses import replace
from unittest import TestCase
from uuid import UUID

from app.domain.types import (
    ConfigurationSummary,
    MetCount,
    ProjectSettings,
    RoleReq,
    SkillCounts,
    SkillReq,
    StudentInput,
)
from app.modules.evaluation.service import evaluate_team, explanation_items, summarize

SKILL = UUID(int=100)
ROLE = UUID(int=200)
OTHER_ROLE = UUID(int=201)


def student(index=1, **kwargs):
    return StudentInput(entry_id=UUID(int=index), complete=True, **kwargs)


class EvaluationOutputTests(TestCase):
    def setUp(self):
        self.other_skill = UUID(int=101)
        self.settings = ProjectSettings(
            1, 5, skill_reqs=(SkillReq(SKILL, 2, 1), SkillReq(self.other_skill, 3, 1)),
            role_reqs=(RoleReq(ROLE, 1), RoleReq(OTHER_ROLE, 1)),
            experience_required=True, min_shared_hours=2,
        )
        self.first = [
            student(1, skills={SKILL: 2, self.other_skill: 1}, roles=frozenset({ROLE}),
                    slots=frozenset({8, 9}), has_experience=True),
            StudentInput(UUID(int=2), complete=False),
        ]
        self.second = [
            student(3, roles=frozenset({ROLE, OTHER_ROLE})),
            StudentInput(UUID(int=4), complete=False),
        ]

    def test_summary_counts_team_skill_pairs_and_whole_team_criteria(self):
        self.assertEqual(summarize([self.first, self.second], self.settings), ConfigurationSummary(
            required_skills=SkillCounts(covered=1, weak=1, missing=2),
            experience=MetCount(1, 2), preferred_roles=MetCount(1, 2),
            shared_hours=MetCount(1, 2), profile_incomplete_count=2,
        ))

    def test_empty_configuration_and_unconfigured_criteria(self):
        self.assertEqual(summarize([], self.settings), ConfigurationSummary(
            SkillCounts(0, 0, 0), MetCount(0, 0), MetCount(0, 0), MetCount(0, 0), 0,
        ))
        settings = ProjectSettings(1, 5)
        members = [student(has_experience=True)]
        self.assertEqual(summarize([members], settings), ConfigurationSummary(
            SkillCounts(0, 0, 0), None, None, MetCount(1, 1), 0,
        ))
        self.assertEqual(explanation_items(evaluate_team(members, settings)), [
            {"key": "explanation.sharedHours.met", "params": {"hours": 0, "minimum": 0}},
        ])

    def test_explanation_items_give_localizable_evidence_and_name_each_unmet_role(self):
        items = explanation_items(evaluate_team(self.first, self.settings))
        self.assertEqual(json.loads(json.dumps(items)), [
            {"key": "explanation.skill.covered", "params": {
                "skillId": str(SKILL), "minLevel": "intermediate", "membersNeeded": 1,
                "membersQualified": 1, "membersWithSkill": 1}},
            {"key": "explanation.skill.weak", "params": {
                "skillId": str(self.other_skill), "minLevel": "advanced", "membersNeeded": 1,
                "membersQualified": 0, "membersWithSkill": 1}},
            {"key": "explanation.experience.met", "params": {"experiencedCount": 1}},
            {"key": "explanation.role.met", "params": {
                "roleId": str(ROLE), "membersNeeded": 1, "membersWithRole": 1}},
            {"key": "explanation.role.not_met", "params": {
                "roleId": str(OTHER_ROLE), "membersNeeded": 1, "membersWithRole": 0}},
            {"key": "explanation.sharedHours.met", "params": {"hours": 2, "minimum": 2}},
            {"key": "explanation.profile.incomplete", "params": {"count": 1}},
        ])
        items = explanation_items(evaluate_team(self.second, self.settings))
        self.assertEqual([item for item in items if item["key"] == "explanation.skill.missing"], [
            {"key": "explanation.skill.missing", "params": {
                "skillId": str(skill_id), "minLevel": level, "membersNeeded": 1,
                "membersQualified": 0, "membersWithSkill": 0}}
            for skill_id, level in [(SKILL, "intermediate"), (self.other_skill, "advanced")]
        ])
        self.assertIn({"key": "explanation.experience.not_met",
                       "params": {"experiencedCount": 0}}, items)
        self.assertIn({"key": "explanation.sharedHours.not_met",
                       "params": {"hours": 0, "minimum": 2}}, items)


class EvaluateTeamTests(TestCase):
    def test_skill_levels_and_member_thresholds(self):
        settings = ProjectSettings(1, 5, skill_reqs=(SkillReq(SKILL, 2, 2),))
        cases = [
            ([], "missing", 0, 0),
            ([{}], "missing", 0, 0),
            ([{SKILL: 1}, {SKILL: 1}], "weak", 0, 2),
            ([{SKILL: 3}, {SKILL: 1}], "weak", 1, 2),
            ([{SKILL: 2}, {SKILL: 3}], "covered", 2, 2),
            ([{SKILL: 2}, {SKILL: 3}, {SKILL: 2}], "covered", 3, 3),
        ]
        for skills, status, qualified, present in cases:
            with self.subTest(skills=skills):
                result = evaluate_team(
                    [student(i + 1, skills=value) for i, value in enumerate(skills)], settings
                ).skills[0]
                self.assertEqual(result.status, status)
                self.assertEqual(result.members_qualified, qualified)
                self.assertEqual(result.members_with_skill, present)
                self.assertEqual((result.skill_id, result.min_level, result.members_needed),
                                 (SKILL, 2, 2))

    def test_experience_optional_and_required(self):
        for required in (False, True):
            for experienced in (False, True):
                with self.subTest(required=required, experienced=experienced):
                    result = evaluate_team(
                        [student(has_experience=experienced)],
                        ProjectSettings(1, 5, experience_required=required),
                    ).experience
                    expected = "not_applicable" if not required else (
                        "met" if experienced else "not_met"
                    )
                    self.assertEqual(result.status, expected)
                    self.assertEqual(result.experienced_count, int(experienced))

    def test_member_can_cover_multiple_roles_but_every_threshold_must_pass(self):
        members = [student(roles=frozenset({ROLE, OTHER_ROLE}))]
        settings = ProjectSettings(1, 5, role_reqs=(RoleReq(ROLE, 1), RoleReq(OTHER_ROLE, 1)))
        result = evaluate_team(members, settings).roles
        self.assertEqual(result.status, "met")
        self.assertEqual([item.members_with_role for item in result.items], [1, 1])
        result = evaluate_team(
            members, replace(settings, role_reqs=(RoleReq(ROLE, 1), RoleReq(OTHER_ROLE, 2)))
        ).roles
        self.assertEqual(result.status, "not_met")
        self.assertEqual([item.role_id for item in result.items if not item.met], [OTHER_ROLE])
        result = evaluate_team(members, replace(settings, role_reqs=())).roles
        self.assertEqual(result.status, "not_applicable")
        self.assertEqual(result.items, ())

    def test_shared_hours_are_intersection_and_minimum_is_inclusive(self):
        members = [
            student(1, slots=frozenset({8, 9, 165})),
            student(2, slots=frozenset({9, 10, 165})),
            student(3, slots=frozenset({9, 165})),
        ]
        for minimum, status in [(0, "met"), (2, "met"), (3, "not_met")]:
            with self.subTest(minimum=minimum):
                result = evaluate_team(
                    members, ProjectSettings(1, 5, min_shared_hours=minimum)
                ).shared_hours
                self.assertEqual(result.slots, frozenset({9, 165}))
                self.assertEqual(result.hours, 2)
                self.assertEqual(result.minimum, minimum)
                self.assertEqual(result.status, status)
        result = evaluate_team(
            members + [student(4, slots=frozenset({10}))],
            ProjectSettings(1, 5, min_shared_hours=1),
        ).shared_hours
        self.assertEqual((result.hours, result.status), (0, "not_met"))

    def test_incomplete_profile_contributes_only_size_and_marker(self):
        incomplete = StudentInput(
            UUID(int=2), complete=False, skills={SKILL: 3}, roles=frozenset({ROLE}),
            has_experience=True, slots=frozenset({10}),
        )
        settings = ProjectSettings(
            2, 3, skill_reqs=(SkillReq(SKILL, 2, 1),), role_reqs=(RoleReq(ROLE, 1),),
            experience_required=True, min_shared_hours=1,
        )
        result = evaluate_team([student(slots=frozenset({8})), incomplete], settings)
        self.assertEqual((result.size, result.size_status), (2, "ok"))
        self.assertEqual(result.incomplete_entry_ids, (incomplete.entry_id,))
        self.assertEqual(result.skills[0].status, "missing")
        self.assertEqual(result.skills[0].members_with_skill, 0)
        self.assertEqual(result.experience.experienced_count, 0)
        self.assertEqual(result.experience.status, "not_met")
        self.assertEqual(result.roles.status, "not_met")
        self.assertEqual(result.shared_hours.slots, frozenset({8}))
        self.assertEqual(result.shared_hours.status, "met")

    def test_no_complete_profiles_have_zero_shared_hours(self):
        for members in ([], [StudentInput(UUID(int=1), complete=False)]):
            for minimum, status in [(0, "met"), (1, "not_met")]:
                with self.subTest(members=members, minimum=minimum):
                    result = evaluate_team(
                        members, ProjectSettings(2, 5, min_shared_hours=minimum)
                    )
                    self.assertEqual(result.size_status, "below_min")
                    self.assertEqual(result.shared_hours.hours, 0)
                    self.assertEqual(result.shared_hours.slots, frozenset())
                    self.assertEqual(result.shared_hours.status, status)

    def test_size_boundaries_are_reported_without_rejecting_team(self):
        for size, status in [(0, "below_min"), (1, "below_min"), (2, "ok"),
                             (3, "ok"), (4, "above_max")]:
            with self.subTest(size=size):
                result = evaluate_team([student(i + 1) for i in range(size)], ProjectSettings(2, 3))
                self.assertEqual((result.size, result.size_status), (size, status))

    def test_repeatable_does_not_mutate_and_ignores_generation_importance(self):
        members = [student(skills={SKILL: 2}, slots=frozenset({8, 9}))]
        settings = ProjectSettings(1, 5, skill_reqs=(SkillReq(SKILL, 2, 1),))
        before = deepcopy((members, settings))
        result = evaluate_team(members, settings)
        self.assertEqual(result, evaluate_team(members, settings))
        self.assertEqual((members, settings), before)
        self.assertEqual(result, evaluate_team(
            members, replace(settings, importance={key: "high" for key in settings.importance})
        ))
