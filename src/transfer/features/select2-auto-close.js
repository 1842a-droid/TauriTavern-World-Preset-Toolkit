import { getJQuery } from '../core/utils.js';

const boundContainers = new Set(); // 用于跟踪已绑定的容器

function closeOpenSelect2InDrawer(drawer) {
  const $ = getJQuery();
  if (!$ || !drawer) return;
  const $drawer = $(drawer);
  const $openSelects = $drawer.find('select.select2-hidden-accessible').filter((_, el) => {
    const instance = $(el).data('select2');
    return typeof instance?.isOpen === 'function' && instance.isOpen();
  });

  $openSelects.each((_, el) => {
    if (typeof $(el).select2 === 'function') {
      $(el).select2('close');
    }
  });
}

/**
 * 为指定容器绑定 select2 自动关闭逻辑
 * @param {string} containerId - 容器的 ID（如 'left-nav-panel' 或 'preset-transfer-modal'）
 * @param {Object} options - 可选配置
 * @param {string} options.requiredClass - 容器必须具有的类名（可选）
 */
export function bindSelect2AutoClose(containerId, options = {}) {
  if (boundContainers.has(containerId) || typeof document === 'undefined') return;
  boundContainers.add(containerId);

  const { requiredClass } = options;

  const handler = (event) => {
    const container = document.getElementById(containerId);
    if (!container) return;

    // 如果指定了必需的类名，检查容器是否具有该类
    if (requiredClass && !container.classList.contains(requiredClass)) return;

    const target = event?.target;
    const inContainer = target instanceof Element && container.contains(target);
    const inDropdown = target instanceof Element && target.closest('.select2-container, .select2-dropdown');

    // 只有在容器内滚动，但不在下拉菜单内时，才关闭 select2
    if (!inContainer) return; // 不在容器内，不处理
    if (inDropdown) return; // 在下拉菜单内，不关闭（允许滚动）
    closeOpenSelect2InDrawer(container); // 在容器内但不在下拉菜单内，关闭
  };

  // 监听 wheel 和 touchmove 事件(用于检测滚动手势)
  document.addEventListener('wheel', handler, { capture: true, passive: true });
  document.addEventListener('touchmove', handler, { capture: true, passive: true });

  // 监听 scroll 事件(用于检测实际的滚动行为)
  // 使用 capture 阶段捕获所有滚动事件
  document.addEventListener('scroll', handler, { capture: true, passive: true });
}
