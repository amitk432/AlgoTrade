import type { Meta, StoryObj } from '@storybook/react';
import { Spinner } from '../Badge';

const meta: Meta<typeof Spinner> = {
  title: 'UI/Spinner',
  component: Spinner,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg'],
    },
    variant: {
      control: 'select',
      options: ['default', 'primary', 'inverse'],
    },
  },
};

export default meta;
type Story = StoryObj<typeof Spinner>;

export const SpinnerDefault: Story = {
  args: {
    size: 'md',
  },
};

export const SpinnerSmall: Story = {
  args: {
    size: 'sm',
  },
};

export const SpinnerLarge: Story = {
  args: {
    size: 'lg',
  },
};

export const SpinnerPrimary: Story = {
  args: {
    size: 'md',
    variant: 'primary',
  },
};

export const SpinnerInverse: Story = {
  args: {
    size: 'md',
    variant: 'inverse',
  },
};