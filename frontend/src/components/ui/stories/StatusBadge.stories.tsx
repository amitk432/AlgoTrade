import type { Meta, StoryObj } from '@storybook/react';
import { StatusBadge } from '../Badge';
import { Icon } from '../Icon';

const meta: Meta<typeof StatusBadge> = {
  title: 'UI/StatusBadge',
  component: StatusBadge,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    status: {
      control: 'select',
      options: ['armed', 'triggered', 'monitoring', 'waiting', 'error', 'connected', 'disconnected', 'warning'],
    },
    size: {
      control: 'select',
      options: ['sm', 'md'],
    },
  },
};

export default meta;
type Story = StoryObj<typeof StatusBadge>;

export const Armed: Story = {
  args: {
    status: 'armed',
    label: 'Protection Armed',
  },
};

export const Triggered: Story = {
  args: {
    status: 'triggered',
    label: 'Protection Triggered',
  },
};

export const Monitoring: Story = {
  args: {
    status: 'monitoring',
    label: 'Monitoring',
  },
};

export const Waiting: Story = {
  args: {
    status: 'waiting',
    label: 'Waiting',
  },
};

export const Error: Story = {
  args: {
    status: 'error',
    label: 'Error',
  },
};

export const Connected: Story = {
  args: {
    status: 'connected',
    label: 'Delta Connected',
  },
};

export const Disconnected: Story = {
  args: {
    status: 'disconnected',
    label: 'Disconnected',
  },
};

export const Warning: Story = {
  args: {
    status: 'warning',
    label: 'Warning',
  },
};