'use strict';

/**
 * DEMO DATA — fictional users seeded so the app is explorable on first run.
 * Every demo account uses the password `demo1234`. Seeding is env-gated
 * (SEED_DEMO): on for local development, OFF by default in production.
 */
const DEMO_PASSWORD = 'demo1234';

const DEMO_USERS = [
  {
    name: 'Aarav Mehta', email: 'aarav@demo.skillswap.app', location: 'Mumbai',
    bio: 'CS student who loves teaching Python to beginners. Want to design better posters for our college fest.',
    teach: [{ skill: 'Python', level: 'advanced' }, { skill: 'Data Structures', level: 'intermediate' }],
    learn: [{ skill: 'Graphic Design' }, { skill: 'Public Speaking' }],
  },
  {
    name: 'Priya Nair', email: 'priya@demo.skillswap.app', location: 'Mumbai',
    bio: 'Freelance graphic designer. I can teach design tools and visual basics; I want to automate my work with Python.',
    teach: [{ skill: 'Graphic Design', level: 'advanced' }, { skill: 'Photography', level: 'intermediate' }],
    learn: [{ skill: 'Python' }, { skill: 'Web Development' }],
  },
  {
    name: 'Rohan Shah', email: 'rohan@demo.skillswap.app', location: 'Pune',
    bio: 'Frontend developer building small products. Happy to teach web development, keen to learn UI/UX properly.',
    teach: [{ skill: 'Web Development', level: 'advanced' }, { skill: 'JavaScript', level: 'advanced' }],
    learn: [{ skill: 'UI/UX' }, { skill: 'Graphic Design' }],
  },
  {
    name: 'Sneha Kulkarni', email: 'sneha@demo.skillswap.app', location: 'Pune',
    bio: 'Product designer. I teach UI/UX and design thinking; I want to build my own portfolio site.',
    teach: [{ skill: 'UI/UX Design', level: 'advanced' }, { skill: 'Graphic Design', level: 'intermediate' }],
    learn: [{ skill: 'Web Development' }, { skill: 'JavaScript' }],
  },
  {
    name: 'Kabir Singh', email: 'kabir@demo.skillswap.app', location: 'Delhi',
    bio: 'Guitarist for 8 years, teaches fingerstyle. Preparing for placements and want help with data structures.',
    teach: [{ skill: 'Guitar', level: 'advanced' }, { skill: 'Music Theory', level: 'intermediate' }],
    learn: [{ skill: 'Data Structures' }, { skill: 'Python' }],
  },
  {
    name: 'Ananya Iyer', email: 'ananya@demo.skillswap.app', location: 'Bengaluru',
    bio: 'Data analyst. I can teach Excel and data basics; I want to speak more confidently in presentations.',
    teach: [{ skill: 'Excel', level: 'advanced' }, { skill: 'Data Science', level: 'intermediate' }],
    learn: [{ skill: 'Public Speaking' }, { skill: 'English Speaking' }],
  },
  {
    name: 'Vikram Rao', email: 'vikram@demo.skillswap.app', location: 'Bengaluru',
    bio: 'Toastmasters member and sales trainer. I coach public speaking; I want to get better at Excel reporting.',
    teach: [{ skill: 'Public Speaking', level: 'advanced' }, { skill: 'English Speaking', level: 'advanced' }],
    learn: [{ skill: 'Excel' }, { skill: 'Photography' }],
  },
  {
    name: 'Meera Joshi', email: 'meera@demo.skillswap.app', location: 'Mumbai',
    bio: 'Photographer and video editor. I teach camera basics; I want to learn guitar for fun.',
    teach: [{ skill: 'Photography', level: 'advanced' }, { skill: 'Video Editing', level: 'intermediate' }],
    learn: [{ skill: 'Guitar' }, { skill: 'Python' }],
  },
];

module.exports = { DEMO_USERS, DEMO_PASSWORD };
