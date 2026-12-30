import {useState, type ReactElement} from 'react';
import { ActionTooltip, Button } from '@gravity-ui/uikit';
import { DropdownMenu, type DropdownMenuProps } from '@gravity-ui/uikit/legacy';

type Props = Pick<DropdownMenuProps<unknown>, 'disabled' | 'items' | 'menuProps' | 'popupProps'> & {
  label: string;
  icon: ReactElement;
  size: 'm' | 'l';
  loading?: boolean;
};

export default function ActionMenuButton({label, icon, loading, size, disabled, ...menu}: Props) {
  const [open, setOpen] = useState(false);
  // A tap can leave focus on the trigger. Hide its tooltip while the menu is open
  // so the tooltip's floating layer cannot intercept taps on the first item.
  return <DropdownMenu {...menu} size={size} disabled={disabled} open={open} onOpenToggle={setOpen}
    renderSwitcher={props => (
      <ActionTooltip title={label} disabled={open}>
        <Button {...props} size={size} view="flat" aria-label={label} aria-haspopup="menu"
          aria-expanded={open} disabled={disabled} loading={loading}>
          <Button.Icon>{icon}</Button.Icon>
        </Button>
      </ActionTooltip>
    )} />;
}
