import type { PermissionFixture } from './permission'
import type { RoleFixture } from './role'
import type { UserFixture } from './user'

export class FixtureUtils {
  static addBaseSeeds = (permissionFixture: PermissionFixture, roleFixture: RoleFixture, userFixture: UserFixture) => {
    const permissions = permissionFixture.entity

    for (const role of roleFixture.entity) {
      roleFixture.addPermissions(role, permissions)
    }

    userFixture.entity.set(`roles`, roleFixture.entity)
  }
}
