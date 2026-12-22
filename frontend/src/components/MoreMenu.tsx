import { Icon } from './Icon.tsx';
import { useMenuPopover } from './useMenuPopover.ts';

export interface MoreAction { label: string; onClick: () => void; disabled?: boolean }

/** «⋯»: lo que se usa de vez en cuando (exportar, imprimir, importar), en un menú y no ocupando sitio. */
export function MoreMenu({ actions, label = 'Más opciones' }: { actions: MoreAction[]; label?: string }) {
  const menu = useMenuPopover(180);
  if (!actions.length) return null;
  return (
    <>
      <button ref={menu.btn} type="button" className="btn btn--icon tool-btn" popoverTarget={menu.id} aria-haspopup="menu" aria-label={label} title={label}>
        <Icon name="more" size={20} />
      </button>
      <div {...menu.menuProps} aria-label={label} className="list-menu">
        {actions.map((a) => (
          <button key={a.label} type="button" role="menuitem" className="list-menu__item list-menu__item--plain" disabled={a.disabled} onClick={() => menu.pick(a.onClick)}>
            <span className="list-menu__name">{a.label}</span>
          </button>
        ))}
      </div>
    </>
  );
}
