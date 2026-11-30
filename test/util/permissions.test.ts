import { expect, test } from "bun:test";
import { Schema } from "effect";

import { GuildId } from "@/model/guild";
import {
  Permission,
  PermissionFlags,
  PermissionOverwrite,
  PermissionOverwriteType,
} from "@/model/permission";
import { Role, RoleId } from "@/model/role";
import { UserId } from "@/model/user";
import {
  ALL_PERMISSIONS,
  NONE_PERMISSIONS,
  computeBasePermissions,
  computeChannelPermissions,
  computeOverwrites,
} from "@/util";

const guildId = Schema.decodeSync(GuildId)("100000000000000001");
const everyoneRoleId = Schema.decodeSync(RoleId)(String(guildId));
const modRoleId = Schema.decodeSync(RoleId)("200000000000000001");
const helperRoleId = Schema.decodeSync(RoleId)("200000000000000002");
const adminRoleId = Schema.decodeSync(RoleId)("200000000000000003");
const unusedRoleId = Schema.decodeSync(RoleId)("200000000000000004");
const ownerId = Schema.decodeSync(UserId)("300000000000000001");
const memberId = Schema.decodeSync(UserId)("300000000000000002");

const makePermissions = (...flags: ReadonlyArray<Parameters<typeof NONE_PERMISSIONS.add>[0]>) => {
  let current = NONE_PERMISSIONS;

  for (const flag of flags) {
    current = current.add(flag);
  }

  return current;
};

const roleOverwrite = (
  id: RoleId,
  allow: ReturnType<typeof makePermissions>,
  deny: ReturnType<typeof makePermissions>,
): PermissionOverwrite => ({
  id,
  type: PermissionOverwriteType.enums.Role,
  allow,
  deny,
});

const memberOverwrite = (
  id: UserId,
  allow: ReturnType<typeof makePermissions>,
  deny: ReturnType<typeof makePermissions>,
): PermissionOverwrite => ({
  id,
  type: PermissionOverwriteType.enums.Member,
  allow,
  deny,
});

test("ALL_PERMISSIONS includes every documented PermissionFlag and passes Schema encoding", () => {
  expect(ALL_PERMISSIONS.has("Administrator")).toBe(true);
  expect(ALL_PERMISSIONS.has("ViewChannel")).toBe(true);
  expect(ALL_PERMISSIONS.has("SendMessages")).toBe(true);
  expect(ALL_PERMISSIONS.has("BypassSlowmode")).toBe(true);
  expect(ALL_PERMISSIONS.toArray()).toHaveLength(52);
  expect(NONE_PERMISSIONS.bits).toBe(0n);

  const encoded = Schema.encodeSync(PermissionFlags)(ALL_PERMISSIONS);

  expect(Schema.decodeSync(PermissionFlags)(encoded).bits).toBe(ALL_PERMISSIONS.bits);
});

test("computeBasePermissions combines @everyone and assigned roles, ignoring unassigned roles", () => {
  const roles = [
    { id: everyoneRoleId, permissions: makePermissions("ViewChannel", "ReadMessageHistory") },
    { id: modRoleId, permissions: makePermissions("KickMembers", "ManageMessages") },
    { id: unusedRoleId, permissions: makePermissions("BanMembers") },
  ];

  const everyoneOnly = computeBasePermissions({
    guildId,
    ownerId,
    roles,
    memberRoleIds: [],
    userId: memberId,
  });

  expect(everyoneOnly.all(["ViewChannel", "ReadMessageHistory"])).toBe(true);
  expect(everyoneOnly.any(["KickMembers", "BanMembers"])).toBe(false);

  const withMod = computeBasePermissions({
    guildId,
    ownerId,
    roles,
    memberRoleIds: [modRoleId, Schema.decodeSync(RoleId)("999999999999999999")],
    userId: memberId,
  });

  expect(withMod.all(["ViewChannel", "ReadMessageHistory", "KickMembers", "ManageMessages"])).toBe(
    true,
  );
  expect(withMod.has("BanMembers")).toBe(false);
});

test("computeBasePermissions and computeChannelPermissions honor guild owner and Administrator bypass", () => {
  const roles = [
    { id: everyoneRoleId, permissions: NONE_PERMISSIONS },
    { id: adminRoleId, permissions: makePermissions("Administrator") },
  ];

  const denyAllForMember = [
    memberOverwrite(memberId, NONE_PERMISSIONS, ALL_PERMISSIONS),
    memberOverwrite(ownerId, NONE_PERMISSIONS, ALL_PERMISSIONS),
  ];

  const ownerPerms = computeChannelPermissions({
    guildId,
    ownerId,
    roles: [],
    memberRoleIds: [],
    userId: ownerId,
    overwrites: denyAllForMember,
  });

  expect(ownerPerms.bits).toBe(ALL_PERMISSIONS.bits);

  const adminPerms = computeChannelPermissions({
    guildId,
    ownerId,
    roles,
    memberRoleIds: [adminRoleId],
    userId: memberId,
    overwrites: denyAllForMember,
  });

  expect(adminPerms.bits).toBe(ALL_PERMISSIONS.bits);
});

test("computeChannelPermissions applies @everyone, combined roles (denies then allows), then member overwrites", () => {
  const roles = [
    {
      id: everyoneRoleId,
      permissions: makePermissions("ViewChannel", "SendMessages", "AddReactions"),
    },
    {
      id: modRoleId,
      permissions: makePermissions("ManageMessages"),
    },
    {
      id: helperRoleId,
      permissions: makePermissions("EmbedLinks"),
    },
  ];

  const overwrites = [
    roleOverwrite(
      everyoneRoleId,
      makePermissions("AttachFiles"),
      makePermissions("SendMessages", "AddReactions"),
    ),
    roleOverwrite(modRoleId, makePermissions("SendMessages"), makePermissions("EmbedLinks")),
    roleOverwrite(helperRoleId, makePermissions("EmbedLinks"), makePermissions("SendMessages")),
    memberOverwrite(memberId, makePermissions("AddReactions"), makePermissions("AttachFiles")),
  ];

  const effective = computeChannelPermissions({
    guildId,
    ownerId,
    roles,
    memberRoleIds: [everyoneRoleId, modRoleId, helperRoleId],
    userId: memberId,
    overwrites,
  });

  expect(effective.has("ViewChannel")).toBe(true);
  expect(effective.has("ManageMessages")).toBe(true);
  expect(effective.has("SendMessages")).toBe(true);
  expect(effective.has("EmbedLinks")).toBe(true);
  expect(effective.has("AddReactions")).toBe(true);
  expect(effective.has("AttachFiles")).toBe(false);
});

test("computeChannelPermissions lets member overwrite override role allows and works with decoded models", () => {
  const decodedRole = Schema.decodeSync(Role)({
    id: String(everyoneRoleId),
    name: "@everyone",
    color: 0,
    colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
    hoist: false,
    position: 0,
    permissions: makePermissions("ViewChannel", "SendMessages").toString(),
    managed: false,
    mentionable: false,
    flags: 0,
  });

  const decodedOverwrite = Schema.decodeSync(PermissionOverwrite)({
    id: String(memberId),
    type: 1,
    allow: "0",
    deny: makePermissions("SendMessages").toString(),
  });

  const effective = computeChannelPermissions({
    guildId,
    ownerId,
    roles: [decodedRole],
    memberRoleIds: [],
    userId: memberId,
    overwrites: [decodedOverwrite],
  });

  expect(effective.has("ViewChannel")).toBe(true);
  expect(effective.has("SendMessages")).toBe(false);

  const standalone = computeOverwrites(new Permission({ bits: decodedRole.permissions.bits }), {
    guildId,
    memberRoleIds: [],
    userId: memberId,
  });

  expect(standalone.all(["ViewChannel", "SendMessages"])).toBe(true);
});
