import type { Meta, StoryObj } from '@storybook/react';
import { Tabs, TabPanels, TabPanel } from '../Badge';
import { Icon } from '../Icon';

const meta: Meta<typeof Tabs> = {
  title: 'UI/Tabs',
  component: Tabs,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    variant: {
      control: 'select',
      options: ['default', 'segmented', 'pills'],
    },
  },
};

const tabItems = [
  { value: 'tab1', label: 'Tab 1', icon: <Icon name="home" width="16" height="16" /> },
  { value: 'tab2', label: 'Tab 2', icon: <Icon name="settings" width="16" height="16" /> },
  { value: 'tab3', label: 'Tab 3', icon: <Icon name="user" width="16" height="16" />, disabled: true },
];

export default meta;
type Story = StoryObj<typeof Tabs>;

export const TabsDefault: Story = {
  args: {
    tabs: tabItems,
    value: 'tab1',
    onChange: (v) => console.log('Tab changed:', v),
  },
};

export const TabsSegmented: Story = {
  args: {
    tabs: tabItems,
    value: 'tab1',
    onChange: (v) => console.log('Tab changed:', v),
    variant: 'segmented',
  },
};

export const TabsPills: Story = {
  args: {
    tabs: tabItems,
    value: 'tab1',
    onChange: (v) => console.log('Tab changed:', v),
    variant: 'pills',
  },
};

export const TabsWithCounts: Story = {
  args: {
    tabs: [
      { value: 'all', label: 'All', count: 42 },
      { value: 'active', label: 'Active', count: 15 },
      { value: 'pending', label: 'Pending', count: 8 },
      { value: 'closed', label: 'Closed', count: 17 },
    ],
    value: 'all',
    onChange: (v) => console.log('Tab changed:', v),
  },
};