import type { Meta, StoryObj } from '@storybook/react';
import { CircularProgress } from '../Badge';

const meta: Meta<typeof CircularProgress> = {
  title: 'UI/CircularProgress',
  component: CircularProgress,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    value: { control: { type: 'range', min: 0, max: 100, step: 1 } },
    max: { control: { type: 'range', min: 10, max: 200, step: 10 } },
    size: { control: { type: 'range', min: 24, max: 120, step: 4 } },
    strokeWidth: { control: { type: 'range', min: 2, max: 12, step: 1 } },
    variant: {
      control: 'select',
      options: ['default', 'success', 'warning', 'error'],
    },
    showLabel: { control: 'boolean' },
  },
};

export default meta;
type Story = StoryObj<typeof CircularProgress>;

export const CircularDefault: Story = {
  args: {
    value: 65,
    showLabel: true,
  },
};

export const CircularSuccess: Story = {
  args: {
    value: 80,
    variant: 'success',
    showLabel: true,
  },
};

export const CircularWarning: Story = {
  args: {
    value: 75,
    variant: 'warning',
    showLabel: true,
  },
};

export const CircularError: Story = {
  args: {
    value: 90,
    variant: 'error',
    showLabel: true,
  },
};

export const CircularSmall: Story = {
  args: {
    value: 45,
    size: 32,
    strokeWidth: 3,
    showLabel: false,
  },
};

export const CircularLarge: Story = {
  args: {
    value: 75,
    size: 80,
    strokeWidth: 6,
    showLabel: true,
  },
};

export const CircularComplete: Story = {
  args: {
    value: 100,
    variant: 'success',
    showLabel: true,
  },
};