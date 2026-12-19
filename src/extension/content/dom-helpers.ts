export function setNativeInputValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;

  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }

  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
}

export function setNativeChecked(el: HTMLInputElement, desired: boolean): void {
  if (el.checked !== desired) {
    el.click();
  }
  if (el.checked !== desired) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked');
    if (descriptor?.set) {
      descriptor.set.call(el, desired);
    } else {
      el.checked = desired;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

export function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.closest('[hidden], [aria-hidden="true"]')) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0 || el.getClientRects().length > 0;
}

export function getControlLabelText(el: HTMLElement): string {
  const parts: string[] = [];

  const id = el.getAttribute('id');
  if (id) {
    const escapedId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id;
    const explicitLabels = document.querySelectorAll(`label[for="${escapedId}"]`);
    explicitLabels.forEach((lbl) => {
      if (lbl.textContent?.trim()) parts.push(lbl.textContent.trim());
    });
  }

  const wrappingLabel = el.closest('label');
  if (wrappingLabel?.textContent?.trim()) {
    parts.push(wrappingLabel.textContent.trim());
  }

  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel?.trim()) parts.push(ariaLabel.trim());

  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    for (const refId of labelledBy.split(/\s+/)) {
      const refEl = document.getElementById(refId);
      if (refEl?.textContent?.trim()) parts.push(refEl.textContent.trim());
    }
  }

  // Check immediate parent/sibling label or heading text in form field wrappers
  const fieldWrapper = el.closest(
    '.field, .form-group, .form-field, [data-field], [data-automation-id], [data-knockout], fieldset, tr, div',
  );
  if (fieldWrapper) {
    const directLabel = fieldWrapper.querySelector('label, legend, .field-label, .label');
    if (directLabel && !directLabel.contains(el) && directLabel.textContent?.trim()) {
      parts.push(directLabel.textContent.trim());
    }
  }

  const placeholder = el.getAttribute('placeholder');
  if (placeholder?.trim()) parts.push(placeholder.trim());

  const automationId = el.getAttribute('data-automation-id');
  if (automationId?.trim()) parts.push(automationId.trim());

  const name = el.getAttribute('name');
  if (name?.trim()) parts.push(name.trim());

  if (id?.trim()) parts.push(id.trim());

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}
