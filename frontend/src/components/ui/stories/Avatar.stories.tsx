import type { Meta, StoryObj } from '@storybook/react';
import { Avatar } from '../Badge';

const meta: Meta<typeof Avatar> = {
  title: 'UI/Avatar',
  component: Avatar,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg', 'xl'],
    },
    status: {
      control: 'select',
      options: ['online', 'offline', 'busy', 'away'],
    },
  },
};

export default meta;
type AvatarStory = StoryObj<typeof Avatar>;

export const AvatarWithImage: AvatarStory = {
  args: {
    src: 'https://api.dicebear.com/7.x/avataaars/svg?seed=John',
    name: 'John Doe',
    size: 'md',
    status: 'online',
  },
};

export const AvatarWithInitials: AvatarStory = {
  args: {
    name: 'Jane Smith',
    size: 'lg',
    status: 'online',
  },
};

export const AvatarSmall: AvatarStory = {
  args: {
    name: 'A',
    size: 'sm',
    status: 'offline',
  },
};

export const AvatarLarge: AvatarStory = {
  args: {
    src: 'https://api.dicebear.com/7.x/avataaars/svg?seed=Alice',
    name: 'Alice Johnson',
    size: 'xl',
    status: 'busy',
  },
};

export const AvatarWithStatus: AvatarStory = {
  args: {
    name: 'Bob Wilson',
    size: 'md',
    status: 'away',
  },
};