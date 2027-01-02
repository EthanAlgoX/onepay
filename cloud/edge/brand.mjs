import { check, fields, projectOp } from './api.mjs';
import { EdgeError, containsCredential } from './book.mjs';
import { themes } from '../pages.mjs';

function label(value, max, required) {
  check(
    typeof value === 'string' &&
      value.trim().length <= max &&
      (!required || value.trim()) &&
      !containsCredential(value) &&
      !/[<>\p{Cc}\p{Cf}]/u.test(value) &&
      !/(?:https?:|www\.|@)/i.test(value),
    '请填写简短的品牌文字，勿包含网址、邮箱、代码或密钥。',
  );
  return value.trim();
}
export function merchantBrand(db, origin, owner, id, data) {
  return projectOp(db, origin, 'id=? AND owner=?', [id, owner], (_book, _project, _row, state) => {
    const revision = state.brandRevision ?? 0;
    if (data !== undefined) {
      fields(data, ['action', 'revision', 'name', 'note', 'theme', 'whiteLabel']);
      if (data.revision !== revision)
        throw new EdgeError(409, 'brand_changed', '设置已变化，请刷新后核对。');
      if (data.action === 'reset') {
        fields(data, ['action', 'revision']);
        delete state.checkoutBrand;
      } else {
        check(
          data.action === 'save' && typeof data.theme === 'string' && Object.hasOwn(themes, data.theme),
          '请选择可用主题。',
        );
        check(data.whiteLabel === undefined || typeof data.whiteLabel === 'boolean');
        state.checkoutBrand = {
          ...(data.whiteLabel ? { whiteLabel: true } : {}),
          name: label(data.name, 24, true),
          note: label(data.note, 48, false),
          theme: data.theme,
        };
      }
      state.brandRevision = revision + 1;
    }
    return { revision: state.brandRevision ?? 0, brand: state.checkoutBrand ?? null };
  });
}
