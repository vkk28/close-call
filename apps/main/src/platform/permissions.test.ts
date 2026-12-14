import { expect, it, vi } from 'vitest';
import { createForgePermissionGate } from './permissions';

const request = vi.hoisted(() => vi.fn());
vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira: request }) },
  route: (parts: TemplateStringsArray, ...values: string[]) => String.raw(parts, ...values),
}));
it.each([
  ['10001', 'projectId'],
  ['PAY', 'projectKey'],
])('uses the correct Jira permission selector for %s', async (id, selector) => {
  request
    .mockReset()
    .mockResolvedValue({
      ok: true,
      json: async () => ({
        permissions: {
          BROWSE_PROJECTS: { havePermission: true },
          ADMINISTER_PROJECTS: { havePermission: false },
        },
      }),
    });
  const gate = createForgePermissionGate();
  expect(await gate.isViewerInTeam('viewer', id, 'browse')).toBe(true);
  expect(await gate.canCreateJiraComponent(id)).toBe(false);
  for (const permission of ['BROWSE_PROJECTS', 'ADMINISTER_PROJECTS'])
    expect(request).toHaveBeenCalledWith(
      '/rest/api/3/mypermissions?' + selector + '=' + id + '&permissions=' + permission,
    );
  expect(request).toHaveBeenCalledTimes(2);
});
