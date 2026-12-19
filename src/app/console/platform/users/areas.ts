import type { SectionLink } from '@/ui/section-nav';

/** The two views of Platform → Users and roles: everyone, or the people of one business at a time. */
export function usersAreas(active: 'everyone' | 'by-business'): SectionLink[] {
  return [
    { label: 'Everyone', href: '/console/platform/users', active: active === 'everyone' },
    {
      label: 'By business',
      href: '/console/platform/users/by-business',
      active: active === 'by-business',
    },
  ];
}
