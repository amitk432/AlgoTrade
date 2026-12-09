import type { Meta, StoryObj } from '@storybook/react';
import Button, { IconButton, ToggleButton } from '../Button';
import { Icon } from '../Icon';

const meta: Meta<typeof Button> = {
  title: 'UI/Button',
  component: Button,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    variant: {
      control: 'select',
      options: ['primary', 'secondary', 'ghost', 'danger', 'success'],
    },
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg'],
    },
    loading: { control: 'boolean' },
    fullWidth: { control: 'boolean' },
    asChild: { control: 'boolean' },
  },
};

export default meta;
type Story = StoryObj<typeof Button>;

export const Primary: Story = {
  args: {
    variant: 'primary',
    children: 'Primary Button',
  },
};

export const Secondary: Story = {
  args: {
    variant: 'secondary',
    children: 'Secondary Button',
  },
};

export const Ghost: Story = {
  args: {
    variant: 'ghost',
    children: 'Ghost Button',
  },
};

export const Danger: Story = {
  args: {
    variant: 'danger',
    children: 'Danger Button',
  },
};

export const Success: Story = {
  args: {
    variant: 'success',
    children: 'Success Button',
  },
};

export const Small: Story = {
  args: {
    size: 'sm',
    children: 'Small Button',
  },
};

export const Large: Story = {
  args: {
    size: 'lg',
    children: 'Large Button',
  },
};

export const Loading: Story = {
  args: {
    loading: true,
    children: 'Loading...',
  },
};

export const FullWidth: Story = {
  args: {
    fullWidth: true,
    children: 'Full Width Button',
  },
};

export const WithLeftIcon: Story = {
  args: {
    leftIcon: <Icon name="plus" width="16" height="16" />,
    children: 'Add Item',
  },
};

export const WithRightIcon: Story = {
  args: {
    rightIcon: <Icon name="chevronRight" width="16" height="16" />,
    children: 'Continue',
  },
};

export const Disabled: Story = {
  args: {
    disabled: true,
    children: 'Disabled Button',
  },
};

const iconButtonMeta: Meta<typeof IconButton> = {
  title: 'UI/IconButton',
  component: IconButton,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    variant: {
      control: 'select',
      options: ['ghost', 'primary', 'secondary'],
    },
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg'],
    },
  },
};

export const IconButtonGhost: StoryObj<typeof IconButton> = {
  args: {
    variant: 'ghost',
    'aria-label': 'Menu',
    children: <Icon name="menu" width="20" height="20" />,
  },
};

export const IconButtonPrimary: StoryObj<typeof IconButton> = {
  args: {
    variant: 'primary',
    'aria-label': 'Add',
    children: <Icon name="plus" width="20" height="20" />,
  },
};

export const IconButtonSecondary: StoryObj<typeof IconButton> = {
  args: {
    variant: 'secondary',
    'aria-label': 'Settings',
    children: <Icon name="settings" width="20" height="20" />,
  },
};

const toggleButtonMeta: Meta<typeof ToggleButton> = {
  title: 'UI/ToggleButton',
  component: ToggleButton,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    pressed: { control: 'boolean' },
  },
};

export const ToggleButtonDefault: StoryObj<typeof ToggleButton> = {
  args: {
    pressed: false,
    'aria-label': 'Toggle',
    children: 'Toggle Me',
  },
};

export const ToggleButtonPressed: StoryObj<typeof ToggleButton> = {
  args: {
    pressed: true,
    'aria-label': 'Toggle',
    children: 'Toggle Me',
  },
};