import type { Meta, StoryObj } from '@storybook/react';
import { Toggle } from '../Badge';

const meta: Meta<typeof Toggle> = {
  title: 'UI/Toggle',
  component: Toggle,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg'],
    },
    disabled: { control: 'boolean' },
  },
};

export default meta;
type ToggleStory = StoryObj<typeof Toggle>;

export const ToggleDefault: StoryObj<typeof Toggle> = {
  args: {
    label: 'Enable feature',
    description: 'Toggle to enable or disable this feature',
    defaultChecked: false,
  },
};

export const ToggleChecked: StoryObj<typeof Toggle> = {
  args: {
    label: 'Enable notifications',
    description: 'Receive email notifications for trade updates',
    defaultChecked: true,
  },
};

export const ToggleDisabled: StoryObj<typeof Toggle> = {
  args: {
    label: 'Disabled toggle',
    description: 'This toggle is disabled',
    disabled: true,
  },
};

export const ToggleSmall: StoryObj<typeof Toggle> = {
  args: {
    label: 'Small toggle',
    size: 'sm',
  },
};

export const ToggleLarge: StoryObj<typeof Toggle> = {
  args: {
    label: 'Large toggle',
    size: 'lg',
  },
};

export const ToggleWithDescription: StoryObj<typeof Toggle> = {
  args: {
    label: 'Dark mode',
    description: 'Switch between light and dark theme',
    defaultChecked: true,
  },
};