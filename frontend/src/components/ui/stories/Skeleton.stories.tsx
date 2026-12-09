import type { Meta, StoryObj } from '@storybook/react';
import { Skeleton } from '../Badge';

const meta: Meta<typeof Skeleton> = {
  title: 'UI/Skeleton',
  component: Skeleton,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    variant: {
      control: 'select',
      options: ['text', 'circular', 'rectangular', 'card', 'chart', 'table-row', 'kpi'],
    },
    animation: {
      control: 'select',
      options: ['pulse', 'wave', 'none'],
    },
  },
};

export default meta;
type Story = StoryObj<typeof Skeleton>;

export const SkeletonText: Story = {
  args: {
    variant: 'text',
    className: 'w-64',
  },
};

export const SkeletonCircular: Story = {
  args: {
    variant: 'circular',
  },
};

export const SkeletonRectangular: Story = {
  args: {
    variant: 'rectangular',
    className: 'w-32 h-8',
  },
};

export const SkeletonCard: Story = {
  args: {
    variant: 'card',
  },
};

export const SkeletonChart: Story = {
  args: {
    variant: 'chart',
  },
};

export const SkeletonTableRow: Story = {
  args: {
    variant: 'table-row',
  },
};

export const SkeletonKPI: Story = {
  args: {
    variant: 'kpi',
  },
};

export const SkeletonWave: Story = {
  args: {
    variant: 'text',
    animation: 'wave',
    className: 'w-64',
  },
};