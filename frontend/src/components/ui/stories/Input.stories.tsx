import type { Meta, StoryObj } from '@storybook/react';
import { Input, Textarea, Select, CustomSelect } from '../Input';
import { Icon } from '../Icon';

const inputMeta: Meta<typeof Input> = {
  title: 'UI/Input',
  component: Input,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    state: {
      control: 'select',
      options: ['default', 'error', 'success'],
    },
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg'],
    },
    disabled: { control: 'boolean' },
    required: { control: 'boolean' },
    showToggle: { control: 'boolean' },
  },
};

export default inputMeta;
type Story = StoryObj<typeof Input>;

export const Default: Story = {
  args: {
    placeholder: 'Enter text...',
  },
};

export const WithLabel: Story = {
  args: {
    label: 'Email Address',
    placeholder: 'you@example.com',
    type: 'email',
  },
};

export const WithHint: Story = {
  args: {
    label: 'Password',
    type: 'password',
    hint: 'Must be at least 8 characters',
    showToggle: true,
  },
};

export const WithError: Story = {
  args: {
    label: 'Email',
    type: 'email',
    placeholder: 'you@example.com',
    state: 'error',
    error: 'Invalid email address',
  },
};

export const WithSuccess: Story = {
  args: {
    label: 'Email',
    type: 'email',
    placeholder: 'you@example.com',
    state: 'success',
  },
};

export const WithLeftIcon: Story = {
  args: {
    label: 'Search',
    placeholder: 'Search...',
    leftIcon: <Icon name="search" width="18" height="18" />,
  },
};

export const WithRightIcon: Story = {
  args: {
    label: 'Amount',
    placeholder: '0.00',
    rightIcon: <Icon name="dollar-sign" width="18" height="18" />,
  },
};

export const WithToggle: Story = {
  args: {
    label: 'Password',
    type: 'password',
    placeholder: 'Enter password',
    showToggle: true,
  },
};

export const Disabled: Story = {
  args: {
    disabled: true,
    placeholder: 'Disabled input',
  },
};

export const Small: Story = {
  args: {
    size: 'sm',
    placeholder: 'Small input',
  },
};

export const Large: Story = {
  args: {
    size: 'lg',
    placeholder: 'Large input',
  },
};

export const Required: Story = {
  args: {
    label: 'Username',
    placeholder: 'Enter username',
    required: true,
  },
};

const textareaMeta: Meta<typeof Textarea> = {
  title: 'UI/Textarea',
  component: Textarea,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    state: {
      control: 'select',
      options: ['default', 'error', 'success'],
    },
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg'],
    },
    disabled: { control: 'boolean' },
    required: { control: 'boolean' },
  },
};

export const TextareaDefault: StoryObj<typeof Textarea> = {
  args: {
    placeholder: 'Enter description...',
  },
};

export const TextareaWithLabel: StoryObj<typeof Textarea> = {
  args: {
    label: 'Description',
    placeholder: 'Enter description...',
  },
};

export const TextareaWithError: StoryObj<typeof Textarea> = {
  args: {
    label: 'Bio',
    placeholder: 'Tell us about yourself',
    state: 'error',
    error: 'Bio is too long (max 500 characters)',
  },
};

const selectOption = [
  { value: 'usd', label: 'USD ($)' },
  { value: 'inr', label: 'INR (₹)' },
  { value: 'eur', label: 'EUR (€)' },
];

const selectMeta: Meta<typeof Select> = {
  title: 'UI/Select',
  component: Select,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    state: {
      control: 'select',
      options: ['default', 'error', 'success'],
    },
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg'],
    },
    disabled: { control: 'boolean' },
    required: { control: 'boolean' },
    compact: { control: 'boolean' },
    multiple: { control: 'boolean' },
  },
};



export const SelectDefault: SelectStory = {
  args: {
    options: selectOption,
    placeholder: 'Select currency',
  },
};

export const SelectWithLabel: SelectStory = {
  args: {
    label: 'Currency',
    options: selectOption,
    placeholder: 'Select currency',
  },
};

export const SelectWithError: SelectStory = {
  args: {
    label: 'Currency',
    options: selectOption,
    placeholder: 'Select currency',
    state: 'error',
    error: 'Please select a currency',
  },
};

export const SelectCompact: SelectStory = {
  args: {
    compact: true,
    options: selectOption,
    placeholder: 'Currency',
  },
};

export const SelectMultiple: SelectStory = {
  args: {
    multiple: true,
    options: [
      { value: 'btc', label: 'BTC' },
      { value: 'eth', label: 'ETH' },
      { value: 'sol', label: 'SOL' },
      { value: 'ada', label: 'ADA' },
    ],
    placeholder: 'Select assets',
  },
};

export const SelectDisabled: SelectStory = {
  args: {
    disabled: true,
    options: selectOption,
    placeholder: 'Disabled select',
  },
};

const customSelectMeta: Meta<typeof CustomSelect> = {
  title: 'UI/CustomSelect',
  component: CustomSelect,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    compact: { control: 'boolean' },
    disabled: { control: 'boolean' },
    required: { control: 'boolean' },
    align: {
      control: 'select',
      options: ['left', 'right'],
    },
    searchable: { control: 'boolean' },
  },
};

export const CustomSelectDefault: StoryObj<typeof CustomSelect> = {
  args: {
    ariaLabel: 'Select option',
    value: 'usd',
    onChange: () => {},
    options: [
      { value: 'usd', label: 'USD ($)' },
      { value: 'inr', label: 'INR (₹)' },
      { value: 'eur', label: 'EUR (€)' },
    ],
    placeholder: 'Select currency',
  },
};

export const CustomSelectCompact: StoryObj<typeof CustomSelect> = {
  args: {
    ariaLabel: 'Compact select',
    value: 'usd',
    onChange: () => {},
    options: [
      { value: 'usd', label: 'USD ($)' },
      { value: 'inr', label: 'INR (₹)' },
      { value: 'eur', label: 'EUR (€)' },
    ],
    placeholder: 'Currency',
    compact: true,
  },
};

export const CustomSelectSearchable: StoryObj<typeof CustomSelect> = {
  args: {
    ariaLabel: 'Searchable select',
    value: 'btc',
    onChange: () => {},
    options: [
      { value: 'btc', label: 'Bitcoin (BTC)' },
      { value: 'eth', label: 'Ethereum (ETH)' },
      { value: 'sol', label: 'Solana (SOL)' },
      { value: 'ada', label: 'Cardano (ADA)' },
      { value: 'dot', label: 'Polkadot (DOT)' },
      { value: 'link', label: 'Chainlink (LINK)' },
    ],
    placeholder: 'Search assets...',
    searchable: true,
  },
};

export const CustomSelectWithIcons: StoryObj<typeof CustomSelect> = {
  args: {
    ariaLabel: 'Select with icons',
    value: 'btc',
    onChange: () => {},
    options: [
      { value: 'btc', label: 'Bitcoin', icon: <Icon name="bitcoin" width="16" height="16" /> },
      { value: 'eth', label: 'Ethereum', icon: <Icon name="ethereum" width="16" height="16" /> },
      { value: 'sol', label: 'Solana', icon: <Icon name="solana" width="16" height="16" /> },
    ],
    placeholder: 'Select crypto',
  },
};

export const CustomSelectDisabled: StoryObj<typeof CustomSelect> = {
  args: {
    ariaLabel: 'Disabled select',
    value: 'usd',
    onChange: () => {},
    options: [
      { value: 'usd', label: 'USD ($)' },
      { value: 'inr', label: 'INR (₹)' },
    ],
    placeholder: 'Disabled',
    disabled: true,
  },
};

export const CustomSelectRightAlign: StoryObj<typeof CustomSelect> = {
  args: {
    ariaLabel: 'Right aligned',
    value: 'usd',
    onChange: () => {},
    options: [
      { value: 'usd', label: 'USD ($)' },
      { value: 'inr', label: 'INR (₹)' },
    ],
    placeholder: 'Currency',
    align: 'right',
  },
};