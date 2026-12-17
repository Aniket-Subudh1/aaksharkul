import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AddMembersInput,
  ChangeAddressInput,
  ChangeMemberRolesInput,
  SaveBrandInput,
  SaveRoleInput,
} from './workspace';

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

// M20 T11b.
describe('the brand and the address', () => {
  it('reads a colour, an e-mail and a WhatsApp number as people type them, and blanks as nothing', () => {
    expect(
      SaveBrandInput.parse({ colour: '#ff812e', email: ' Help@Example.com ', whatsapp: '+91 98123-45678' }),
    ).toEqual({
      'logo[]': [],
      colour: '#FF812E',
      email: 'help@example.com',
      whatsapp: '+919812345678',
    });
    expect(SaveBrandInput.parse({ colour: '', email: '', whatsapp: '' })).toMatchObject({
      colour: null,
      email: null,
      whatsapp: null,
    });
    expect(fieldErrors(SaveBrandInput.safeParse({ colour: 'orange', whatsapp: '12345' }))).toEqual({
      colour: ['Choose a colour.'],
      whatsapp: ['Enter a mobile number of ten digits.'],
    });
  });

  it('takes an address of small letters and digits that is not one of ours', () => {
    expect(ChangeAddressInput.parse({ slug: ' Asha-Classes ' })).toEqual({ slug: 'asha-classes' });
    expect(fieldErrors(ChangeAddressInput.safeParse({ slug: 'asha--classes' }))).toEqual({
      slug: ['Use small letters and digits, with single hyphens between words.'],
    });
    expect(fieldErrors(ChangeAddressInput.safeParse({ slug: 'login' }))).toEqual({
      slug: ['This address is reserved. Choose another.'],
    });
  });
});
