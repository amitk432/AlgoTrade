import type { Meta, StoryObj } from '@storybook/react';
import { Tooltip } from '../Badge';
import { Icon } from '../Icon';

const meta: Meta<typeof Tooltip> = {
  title: 'UI/Tooltip',
  component: Tooltip,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    position: {
      control: 'select',
      options: ['top', 'bottom', 'left', 'right'],
    },
    delay: { control: { type: 'range', min: 0, max: 500, step: 50 } },
  },
};

export default meta;
type Story = StoryObj<typeof Tooltip>;

export const TooltipTop: Story = {
  args: {
    content: 'Tooltip on top',
    position: 'top',
    children: <button className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors">Hover me</button>,
  },
};

export const TooltipBottom: Story = {
  args: {
    content: 'Tooltip on bottom',
    position: 'bottom',
    children: <button className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors">Hover me</button>,
  },
};

export const TooltipLeft: Story = {
  args: {
    content: 'Tooltip on left',
    position: 'left',
    children: <button className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors">Hover me</button>,
  },
};

export const TooltipRight: Story = {
  args: {
    content: 'Tooltip on right',
    position: 'right',
    children: <button className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors">Hover me</button>,
  },
};

export const TooltipWithDelay: Story = {
  args: {
    content: 'Tooltip with 500ms delay',
    position: 'top',
    delay: 500,
    children: <button className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors">Hover me</button>,
  },
};