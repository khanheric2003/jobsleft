import { describe, expect, it } from 'vitest';
import { exportTailoredResume } from '../../src/backend/services/exporter.js';
import {
  extractTextFromResumeBuffer,
  parseResumeDeterministic,
} from '../../src/backend/services/resume-parser.js';
import type { ResumeSections, UserProfile } from '../../src/shared/types.js';

describe('resume-parser', () => {
  it('parses summary, education, experience, projects, technical skills, and publications from text', () => {
    const sampleText = `
Jane Doe
jane.doe@example.com | 555-123-4567 | https://linkedin.com/in/janedoe | https://github.com/janedoe

SUMMARY
Full-stack engineer focused on TypeScript, Python, and distributed systems.

EDUCATION
University of Waterloo
Bachelor of Computer Science (Sep 2021 - Jun 2026) · GPA: 3.9/4.0

EXPERIENCE
Acme Labs | Software Engineer Intern (May 2025 - Aug 2025)
- Built a real-time analytics dashboard in React and TypeScript reducing query latency by 30%.
- Deployed Python FastAPI microservices on Docker and PostgreSQL.

PROJECTS
CloudSync Engine (Jan 2025 - Apr 2025)
- Engineered a multi-threaded C++ file sync daemon achieving 3x higher throughput.
- Implemented AES-GCM encryption for zero-knowledge cloud storage.

TECHNICAL SKILLS
Languages: Python, TypeScript, C++, SQL
Frontend: React, Tailwind CSS
Backend: FastAPI, Node.js, PostgreSQL

PUBLICATIONS & CERTIFICATIONS
- AWS Cloud Practitioner Certification
- ACM Student Research Competition Finalist 2025
`;

    const parsed = parseResumeDeterministic(sampleText);
    expect(parsed.contact.fullName).toBe('Jane Doe');
    expect(parsed.contact.email).toBe('jane.doe@example.com');
    expect(parsed.contact.linkedinUrl).toContain('linkedin.com/in/janedoe');
    expect(parsed.contact.githubUrl).toContain('github.com/janedoe');

    expect(parsed.sections.summary).toContain('Full-stack engineer');
    expect(parsed.sections.education).toHaveLength(1);
    expect(parsed.sections.education[0].institution).toContain('Waterloo');
    expect(parsed.sections.education[0].gpa).toBe('3.9/4.0');

    expect(parsed.sections.experience).toHaveLength(1);
    expect(parsed.sections.experience[0].company).toBe('Acme Labs');
    expect(parsed.sections.experience[0].bullets).toHaveLength(2);

    expect(parsed.sections.projects).toHaveLength(1);
    expect(parsed.sections.projects[0].name).toBe('CloudSync Engine');
    expect(parsed.sections.projects[0].description.split('\n')).toHaveLength(2);

    expect(parsed.sections.skills).toContain('Python');
    expect(parsed.sections.skills).toContain('C++');
    expect(parsed.sections.skills).toContain('FastAPI');

    expect(parsed.sections.certifications).toHaveLength(2);
  });

  it('extracts text from a real PDF buffer and parses it into sections', async () => {
    const sections: ResumeSections = {
      summary: 'Backend software engineer building scalable Go and Python services.',
      skills: ['Python', 'Go', 'PostgreSQL', 'Docker', 'Kubernetes'],
      experience: [
        {
          id: 'exp_1',
          company: 'NovaTech',
          role: 'Backend Intern',
          startDate: 'May 2025',
          endDate: 'Aug 2025',
          bullets: ['Reduced API p95 latency by 40% using Redis caching and PostgreSQL indexing.'],
        },
      ],
      projects: [
        {
          id: 'proj_1',
          name: 'VectorSearch',
          technologies: ['Python', 'FastAPI'],
          description: 'Built an approximate nearest-neighbor vector search engine in Python.',
        },
      ],
      education: [
        {
          id: 'edu_1',
          institution: 'University of Alberta',
          degree: 'Bachelor of Science',
          field: 'Computer Science',
          graduationDate: 'Jun 2026',
        },
      ],
      certifications: ['UofA Applied Data Science Certification'],
    };

    const profile: UserProfile = {
      firstName: 'Sam',
      lastName: 'Chen',
      fullName: 'Sam Chen',
      email: 'sam.chen@example.com',
      phone: '555-987-6543',
      location: { city: 'Edmonton', state: 'AB', country: 'Canada', postalCode: 'T6G 2R3' },
      linkedinUrl: 'https://linkedin.com/in/samchen',
      githubUrl: 'https://github.com/samchen',
      portfolioUrl: '',
      currentTitle: 'Software Engineer',
      currentCompany: 'NovaTech',
      yearsOfExperience: 1,
      workAuthorization: 'Yes',
      requiresSponsorship: false,
      willingToRelocate: true,
      desiredSalary: '80000',
      noticePeriod: '2 weeks',
      customAnswers: {},
      updatedAt: new Date().toISOString(),
    };

    const exported = await exportTailoredResume({
      format: 'pdf',
      jobId: 'job_test',
      sections,
      profile,
      version: 1,
    });

    const extractedText = await extractTextFromResumeBuffer('sam-resume.pdf', exported.buffer);
    expect(extractedText).toContain('NovaTech');
    expect(extractedText).toContain('VectorSearch');
    expect(extractedText).toContain('PostgreSQL');

    const parsed = parseResumeDeterministic(extractedText);
    expect(parsed.sections.experience.length).toBeGreaterThanOrEqual(1);
    expect(parsed.sections.projects.length).toBeGreaterThanOrEqual(1);
    expect(parsed.sections.skills.length).toBeGreaterThanOrEqual(3);
  });
});
