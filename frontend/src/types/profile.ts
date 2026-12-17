export type User = { name: string; phone: string; email: string; username: string; step: number; onboarded: boolean }
export type Academic = { university?: string; college: string; degree: string; branch: string; year: number; semester: number; graduationYear?: number | null; regulation?: string }
export type Career = { interests: string[]; primary: string; role?: string; goal?: string; timeline?: string; preparation?: string }
export type Skill = { name: string; category: string; proficiency: 'BEGINNER' | 'INTERMEDIATE' | 'ADVANCED'; status: 'EXISTING' | 'LEARNING' | 'COMPLETED' }
export type Skills = { items: Skill[]; languages: string; experience: string; improvements: string; startingFromScratch?: boolean }
export const weekdays = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const
export type Weekday = typeof weekdays[number]
export type StudyWindow = { start: number; end: number }
export type Availability = { days: Partial<Record<Weekday, number>>; preferredTime: 'MORNING' | 'AFTERNOON' | 'EVENING' | 'FLEXIBLE'; sessionMinutes: number; academicShare: number; careerMinutes?: number | null; breakMinutes?: number | null; windows?: Partial<Record<Weekday, StudyWindow[]>> | null }
export const priorities = { ACADEMIC_PERFORMANCE: 'Academic performance', PLACEMENT: 'Placement preparation', SKILL_DEVELOPMENT: 'Skill development', COMPETITIVE_EXAMS: 'Competitive examinations', HIGHER_EDUCATION: 'Higher education', PROJECTS: 'Project development', BALANCED: 'Balanced preparation' } as const
export type Priority = keyof typeof priorities
export type Goals = { shortTerm: string; longTerm: string; timeline: string; learning: string; requirements: string; priorities?: Priority[] | null; focus?: 'ACADEMIC' | 'CAREER' | 'BALANCED' | null }
export type Settings = { theme: 'LIGHT' | 'DARK' | 'SYSTEM'; timezone: string }
export type Sections = { academic: Academic; career: Career; skills: Skills; availability: Availability; goals: Goals; settings: Settings }
export type StudentContext = { [K in Exclude<keyof Sections, 'settings'>]: Sections[K] | null }
export type Profile = StudentContext & { step: number; onboarded: boolean; settings: Settings }
export const careerGoal = (career: Career | null | undefined) => career?.goal || career?.primary
export const studyTime = (minutes: number) => [Math.floor(minutes / 60), minutes % 60].map(value => String(value).padStart(2, '0')).join(':')
export const onboardingSections = ['academic', 'career', 'skills', 'availability', 'goals'] as const
export type OnboardingSection = typeof onboardingSections[number]
