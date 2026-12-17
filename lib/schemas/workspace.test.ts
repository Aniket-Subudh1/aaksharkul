import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AddMembersInput, ChangeMemberRolesInput, SaveRoleInput } from './workspace';

const id = 'a'.repeat(24);
const fieldErrors = (result: { success: boolean; error?: z.ZodError }) =>
  result.error ? z.flattenError(result.error).fieldErrors : {};

// M19 T8.
describe('People and Roles inputs', () => {
  it('turn "nothing ticked" into the field message, not a type error', () => {
    expect(fieldErrors(ChangeMemberRolesInput.safeParse({ memberId: id }))).toEqual({
      'roleIds[]': ['Choose at least one role.'],
    });
    expect(SaveRoleInput.parse({ basedOn: 'student', name: 'Guest', description: 'Looks around' })).toMatchObject({
      'permissions[]': [],
    });
  });

  it('take a permission of the list only', () => {
    const role = { basedOn: 'student', name: 'Guest', description: 'Looks around', 'permissions[]': ['members.fly'] };
    expect(fieldErrors(SaveRoleInput.safeParse(role))).toEqual({ 'permissions[]': ['That is not a permission.'] });
  });

  it('read one e-mail a line, skipping blank lines and repeats', () => {
    expect(
      AddMembersInput.parse({ emails: ' A@example.com \r\n\na@example.com\nb@example.com', roleId: id }).emails,
    ).toEqual(['a@example.com', 'b@example.com']);
  });
});
