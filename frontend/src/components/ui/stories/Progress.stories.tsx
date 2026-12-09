import type { Meta, StoryObj } from '@storybook/react';
import { Progress } from '../Badge';

const meta: Meta<typeof Progress> = {
  title: 'UI/Progress',
  component: Progress,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    value: { control: { type: 'range', min: 0, max: 100, step: 1 } },
    max: { control: { type: 'range', min: 10, max: 200, step: 10 } },
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg'],
    },
    showLabel: { control: 'boolean' },
    variant: {
      control: 'select',
      options: ['default', 'success', 'warning', 'error'],
    },
  },
};

export default meta;
type Story = StoryObj<typeof Progress>;

export const ProgressDefault: Story = {
  args: {
    value: 65,
    showLabel: true,
  },
};

export const ProgressSuccess: Story = {
  args: {
    value: 80,
    variant: 'success',
    showLabel: true,
  },
};

export const ProgressWarning: Story = {
  args: {
    value: 75,
    variant: 'warning',
    showLabel: true,
  },
};

export const ProgressError: Story = {
  args: {
    value: 90,
    variant: 'error',
    showLabel: true,
  },
};

export const ProgressSmall: Story = {
  args: {
    value: 45,
    size: 'sm',
    showLabel: true,
  },
};

export const ProgressLarge: Story = {
  args: {
    value: 30,
    size: 'lg',
    showLabel: true,
  },
};

export const ProgressWithoutLabel: Story = {
  args: {
    value: 55,
    showLabel: false,
  },
};

export const ProgressComplete: Story = {
  args: {
    value: 100,
    variant: 'success',
    showLabel: true,
  },
};