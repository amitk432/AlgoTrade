import type { Meta, StoryObj } from '@storybook/react';
import { DropdownMenu } from '../Badge';
import { Icon } from '../Icon';

const meta: Meta<typeof DropdownMenu> = {
  title: 'UI/DropdownMenu',
  component: DropdownMenu,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
};

const dropdownItems = [
  { label: 'Profile', onClick: () => alert('Profile clicked'), icon: <Icon name="user" width="16" height="16" /> },
  { label: 'Settings', onClick: () => alert('Settings clicked'), icon: <Icon name="settings" width="16" height="16" /> },
  { label: 'Help', onClick: () => alert('Help clicked'), icon: <Icon name="help" width="16" height="16" /> },
  { divider: true },
  { label: 'Sign out', onClick: () => alert('Sign out clicked'), icon: <Icon name="logout" width="16" height="16" />, danger: true },
];

export default meta;
type Story = StoryObj<typeof DropdownMenu>;

export const DropdownDefault: Story = {
  args: {
    trigger: <button className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors"><Icon name="menu" width="20" height="20" /></button>,
    items: dropdownItems,
  },
};

export const DropdownRightAlign: Story = {
  args: {
    trigger: <button className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors"><Icon name="more-horizontal" width="20" height="20" /></button>,
    items: dropdownItems,
    align: 'right',
  },
};