import type { Meta, StoryObj } from '@storybook/react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter, KPICard, StatCard } from '../Card';
import Button from '../Button';
import { Icon } from '../Icon';
import { Badge } from '../Badge';

const meta: Meta<typeof Card> = {
  title: 'UI/Card',
  component: Card,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    variant: {
      control: 'select',
      options: ['default', 'compact', 'chart', 'interactive', 'kpi'],
    },
    padding: {
      control: 'select',
      options: ['none', 'sm', 'md', 'lg'],
    },
  },
};

export default meta;
type Story = StoryObj<typeof Card>;

export const Default: Story = {
  args: {
    children: (
      <div>
        <h3 className="text-lg font-semibold">Card Title</h3>
        <p className="text-sm text-[var(--color-muted-foreground)] mt-2">
          This is a default card with some content.
        </p>
      </div>
    ),
  },
};

export const Compact: Story = {
  args: {
    variant: 'compact',
    children: (
      <div>
        <h4 className="font-semibold">Compact Card</h4>
        <p className="text-sm text-[var(--color-muted-foreground)] mt-1">
          Compact padding for dense layouts.
        </p>
      </div>
    ),
  },
};

export const Interactive: Story = {
  args: {
    variant: 'interactive',
    onClick: () => alert('Card clicked!'),
    children: (
      <div>
        <h4 className="font-semibold">Interactive Card</h4>
        <p className="text-sm text-[var(--color-muted-foreground)] mt-1">
          Hover to see the shadow effect.
        </p>
      </div>
    ),
  },
};

export const Chart: Story = {
  args: {
    variant: 'chart',
    children: (
      <div style={{ height: 200 }}>
        <div className="flex items-center justify-center h-full text-[var(--color-muted-foreground)]">
          Chart placeholder
        </div>
      </div>
    ),
  },
};

export const KPI: Story = {
  args: {
    variant: 'kpi',
    children: (
      <div>
        <h4 className="font-semibold">Total Balance</h4>
        <p className="text-2xl font-bold tabular-nums mt-1">$12,345.67</p>
        <p className="text-sm text-[var(--color-muted-foreground)] mt-1">
          +$1,234.56 (11.2%)
        </p>
      </div>
    ),
  },
};

export const WithHeader: Story = {
  args: {
    children: (
      <>
        <CardHeader>
          <CardTitle>Card with Header</CardTitle>
          <CardDescription>This card has a header with title and description</CardDescription>
        </CardHeader>
        <CardContent>
          <p>Card content goes here...</p>
        </CardContent>
        <CardFooter>
          <Button variant="primary">Action</Button>
          <Button variant="secondary">Cancel</Button>
        </CardFooter>
      </>
    ),
  },
};

export const WithFooter: Story = {
  args: {
    children: (
      <>
        <CardContent>
          <p>Are you sure you want to delete this item?</p>
        </CardContent>
        <CardFooter>
          <Button variant="secondary">Cancel</Button>
          <Button variant="danger">Delete</Button>
        </CardFooter>
      </>
    ),
  },
};

export const NoPadding: Story = {
  args: {
    variant: 'default',
    padding: 'none',
    children: (
      <div style={{ height: 100, background: 'var(--color-muted)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        Full bleed content
      </div>
    ),
  },
};

const statCardMeta: Meta<typeof StatCard> = {
  title: 'UI/StatCard',
  component: StatCard,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    variant: {
      control: 'select',
      options: ['default', 'positive', 'negative', 'warning'],
    },
  },
};

export const StatDefault: StoryObj<typeof StatCard> = {
  args: {
    label: 'Total Balance',
    value: '$12,345.67',
    sub: 'Available $8,234.12 · Margin $2,100.00',
  },
};

export const StatPositive: StoryObj<typeof StatCard> = {
  args: {
    label: 'Unrealized P&L',
    value: '+$234.56',
    variant: 'positive',
    trend: { value: '+12.5%', direction: 'up' },
  },
};

export const StatNegative: StoryObj<typeof StatCard> = {
  args: {
    label: 'Drawdown',
    value: '-$1,200.00',
    variant: 'negative',
    trend: { value: '-5.2%', direction: 'down' },
  },
};

export const StatWithTrend: StoryObj<typeof StatCard> = {
  args: {
    label: 'Win Rate',
    value: '68.4%',
    variant: 'positive',
    trend: { value: '+2.1%', direction: 'up' },
  },
};

const kpiCardMeta: Meta<typeof KPICard> = {
  title: 'UI/KPICard',
  component: KPICard,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    variant: {
      control: 'select',
      options: ['default', 'positive', 'negative', 'warning'],
    },
    loading: { control: 'boolean' },
  },
};

export const KPILoading: StoryObj<typeof KPICard> = {
  args: {
    label: 'Total Balance',
    value: '—',
    loading: true,
  },
};

export const KPIPositive: StoryObj<typeof KPICard> = {
  args: {
    label: 'Net P&L',
    value: '+$1,234.56',
    prefix: '$',
    variant: 'positive',
    trend: { value: '+12.5%', direction: 'up' },
  },
};

export const KPINegative: StoryObj<typeof KPICard> = {
  args: {
    label: 'Drawdown',
    value: '-$1,200.00',
    prefix: '$',
    variant: 'negative',
    trend: { value: '-5.2%', direction: 'down' },
  },
};

export const KPIWarning: StoryObj<typeof KPICard> = {
  args: {
    label: 'Margin Usage',
    value: '85%',
    variant: 'warning',
    trend: { value: '+5%', direction: 'up' },
  },
};