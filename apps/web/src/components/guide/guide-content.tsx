'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Play,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useApp, type GuideLanguage } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

const LANG_LABELS: Record<GuideLanguage, string> = {
  en: 'English',
  hi: 'हिन्दी',
  bn: 'বাংলা',
};

const TOC_ITEMS: Record<GuideLanguage, Array<{ id: string; label: string }>> = {
  en: [
    { id: 'getting-started', label: '1. Getting Started' },
    { id: 'credentials', label: '2. Credentials' },
    { id: 'running', label: '3. Running & Schedules' },
    { id: 'doctor', label: '4. Workflow Doctor' },
    { id: 'troubleshooting', label: '5. Common Fixes' },
    { id: 'faq', label: '6. FAQ & Privacy' },
  ],
  hi: [
    { id: 'getting-started', label: '1. शुरुआत' },
    { id: 'credentials', label: '2. क्रेडेंशियल' },
    { id: 'running', label: '3. चलाना व शेड्यूल' },
    { id: 'doctor', label: '4. Workflow Doctor' },
    { id: 'troubleshooting', label: '5. समस्या समाधान' },
    { id: 'faq', label: '6. प्रश्नोत्तर' },
  ],
  bn: [
    { id: 'getting-started', label: '১. শুরু করুন' },
    { id: 'credentials', label: '২. ক্রেডেনশিয়াল' },
    { id: 'running', label: '৩. চালানো ও শিডিউল' },
    { id: 'doctor', label: '৪. Workflow Doctor' },
    { id: 'troubleshooting', label: '৫. সমস্যার সমাধান' },
    { id: 'faq', label: '৬. প্রশ্নোত্তর' },
  ],
};

const COPY: Record<
  GuideLanguage,
  {
    title: string;
    subtitle: string;
    checklistTitle: string;
    tocTitle: string;
    steps: Array<{ label: string; href: string; cta: string }>;
    sections: {
      gettingStarted: {
        title: string;
        intro: string;
        bullets: string[];
        promptsTitle: string;
        prompts: string[];
      };
      credentials: {
        title: string;
        intro: string;
        items: Array<{ name: string; how: string; why: string }>;
        reconnectNote: string;
      };
      running: {
        title: string;
        intro: string;
        items: Array<{ mode: string; desc: string }>;
      };
      doctor: {
        title: string;
        intro: string;
        bullets: string[];
      };
      commonProblems: {
        title: string;
        items: Array<{ problem: string; fix: string; href: string; cta: string }>;
      };
      faq: {
        title: string;
        items: Array<{ q: string; a: string }>;
      };
    };
  }
> = {
  en: {
    title: 'How to Use FlowForge AI',
    subtitle:
      'A clear step-by-step guide to creating, connecting, and running automations without writing code.',
    checklistTitle: 'Your First 3 Minutes',
    tocTitle: 'Quick Jump',
    steps: [
      { label: '1. Connect your own account or API key', href: '/credentials', cta: 'Open Credentials' },
      { label: '2. Generate a workflow using plain English', href: '/workflows', cta: 'Open Workflows' },
      { label: '3. Test with Simulate, then click Run', href: '/executions', cta: 'View Executions' },
    ],
    sections: {
      gettingStarted: {
        title: '1. Getting Started',
        intro:
          'When you create an account, FlowForge automatically creates your own private workspace. Everything you build and every account you connect stays isolated inside your workspace.',
        bullets: [
          'Go to Workflows → click "Generate with AI".',
          'Describe what you want in plain English, Hindi, or Bengali.',
          'FlowForge automatically opens your new draft in the visual workflow editor.',
        ],
        promptsTitle: 'Example Prompts You Can Try',
        prompts: [
          'Every morning, fetch open GitHub issues from owner/repo and save title, state, created_at, and html_url to a Google Sheet tab named GitHub Issues.',
          'Fetch data from my API URL, summarize top highlights with Gemini, and create a Gmail draft.',
          'প্রতিদিন সকালে GitHub issues এনে Google Sheet এ রাখো (Bengali & Hindi prompts also work — add optional repo/Sheet ID in the editor if prompted).',
        ],
      },
      credentials: {
        title: '2. Adding & Reconnecting Credentials',
        intro:
          'Every user connects their own accounts. Credentials are encrypted with AES-256-GCM and never shared across workspaces.',
        items: [
          {
            name: 'Google Sheets',
            how: 'Click Credentials → Connect Google Sheets → Log in with Google and allow spreadsheet access.',
            why: 'Permission asked: Google Sheets (spreadsheets) so FlowForge can read, create tabs, append rows, and format tables for you.',
          },
          {
            name: 'Gmail',
            how: 'Click Credentials → Connect Gmail → Log in with Google and check the Gmail permission box.',
            why: 'Permission asked: gmail.compose & gmail.readonly so FlowForge can create drafts or read/summarize emails for your workflows.',
          },
          {
            name: 'GitHub',
            how: 'Open Credentials → Add Credential → GitHub and paste a Personal Access Token from github.com/settings/tokens.',
            why: 'Uses one clean token flow so Workflows can read repository issues, commits, or pull requests you grant access to.',
          },
          {
            name: 'Gemini API Key (Optional)',
            how: 'Use the built-in Default (Server) AI quota right away, or add your own key from aistudio.google.com/apikey.',
            why: 'Adding your own free key removes the daily shared free limit.',
          },
        ],
        reconnectNote:
          'If a token expires or permissions are missing, click "Reconnect" on the Credentials page (or directly inside the Run prompt) and approve access again.',
      },
      running: {
        title: '3. Running, Simulating & Scheduling',
        intro: 'You can safely preview any workflow before it modifies external spreadsheets or sends messages.',
        items: [
          {
            mode: 'Simulate (Dry Run)',
            desc: 'Tests every step with sample data and zero external writes to Sheets, Gmail, or GitHub.',
          },
          {
            mode: 'Run Workflow',
            desc: 'Executes the live workflow in the background queue. Open Logs or Executions to watch each step complete.',
          },
          {
            mode: 'Activate Schedule',
            desc: 'Runs recurring schedules (such as every morning at 08:00) in your selected timezone.',
          },
        ],
      },
      doctor: {
        title: '4. Workflow Doctor & Automatic Self-Healing',
        intro:
          'FlowForge checks and fixes common setup mistakes automatically when workflows are generated, saved, simulated, or run.',
        bullets: [
          'Fixes mismatched field names (such as url → html_url), unquoted tab names with spaces, and broken expressions automatically.',
          'Saves a version snapshot before applying Doctor repairs so you can restore anytime.',
          'When a workflow needs your own Spreadsheet ID or an account Reconnect, the Run dialog lists every required item clearly.',
        ],
      },
      commonProblems: {
        title: '5. Common Problems & Exact Fixes',
        items: [
          {
            problem: 'Expired or "Missing Scopes" credential',
            fix: 'Open Credentials → click Reconnect on that account and approve all requested permission checkboxes.',
            href: '/credentials',
            cta: 'Fix in Credentials',
          },
          {
            problem: 'Target Google Sheet tab does not exist yet',
            fix: 'FlowForge creates missing tabs automatically on append and formats Row 1 as a frozen bold header.',
            href: '/workflows',
            cta: 'Open Workflows',
          },
          {
            problem: 'Google API is not enabled in your Cloud project',
            fix: 'Open Google Cloud Console → APIs & Services → Library and enable Google Sheets API or Gmail API.',
            href: 'https://console.cloud.google.com/apis/library',
            cta: 'Open Cloud Console',
          },
          {
            problem: 'Gemini model busy (503 high demand)',
            fix: 'FlowForge automatically retries up to 3 times and switches to an available fallback model.',
            href: '/workflows',
            cta: 'Open Workflows',
          },
        ],
      },
      faq: {
        title: '6. FAQ & Privacy',
        items: [
          {
            q: 'Are my API keys and Google tokens visible to other users?',
            a: 'No. Every credential is encrypted with AES-256-GCM, isolated to your workspace, and redacted from logs and responses.',
          },
          {
            q: 'Will running the same GitHub → Sheets workflow twice create duplicate rows?',
            a: 'No. Deduplication checks your configured unique column (such as html_url) and row contents so headers and existing rows are never duplicated.',
          },
          {
            q: 'Where can I read the Privacy Policy and Terms?',
            a: 'View our Privacy Policy (/privacy) and Terms of Service (/terms) anytime from the footer or login page.',
          },
        ],
      },
    },
  },
  hi: {
    title: 'FlowForge AI उपयोग गाइड',
    subtitle: 'बिना कोड लिखे अपने वर्कफ़्लो बनाने, अकाउंट जोड़ने और चलाने की आसान गाइड।',
    checklistTitle: 'शुरुआती 3 कदम',
    tocTitle: 'विषय सूची',
    steps: [
      { label: '1. अपना अकाउंट या API कुंजी जोड़ें', href: '/credentials', cta: 'Credentials खोलें' },
      { label: '2. AI से पहला वर्कफ़्लो बनाएं', href: '/workflows', cta: 'Workflows खोलें' },
      { label: '3. Simulate से जांचें और Run करें', href: '/executions', cta: 'Executions देखें' },
    ],
    sections: {
      gettingStarted: {
        title: '1. शुरुआत करें',
        intro: 'अकाउंट बनाते ही आपका निजी वर्कस्पेस बनता है। आपके सभी डेटा और क्रेडेंशियल केवल आपके वर्कस्पेस में सुरक्षित रहते हैं।',
        bullets: [
          'Workflows में जाएं और "Generate with AI" चुनें।',
          'अंग्रेज़ी, हिन्दी या बंगाली में लिखें कि आप क्या ऑटोमेट करना चाहते हैं।',
          'जेनरेट होने के बाद ड्राफ्ट अपने आप सेव हो जाता है — आप प्रीव्यू देख सकते हैं या सीधे एडिटर खोल सकते हैं।',
        ],
        promptsTitle: 'उदाहरण प्रॉम्प्ट',
        prompts: [
          'Every morning, fetch open GitHub issues from owner/repo and save title, state, created_at, and html_url to a Google Sheet tab named GitHub Issues.',
          'Fetch data from my API URL, summarize with Gemini, and create a Gmail draft.',
        ],
      },
      credentials: {
        title: '2. क्रेडेंशियल जोड़ना और रीकनेक्ट करना',
        intro: 'हर उपयोगकर्ता केवल अपने अकाउंट जोड़ता है। सभी टोकन AES-256-GCM से एन्क्रिप्टेड रहते हैं।',
        items: [
          {
            name: 'Google Sheets',
            how: 'Credentials → Connect Google Sheets पर क्लिक करें और Google से अनुमति दें।',
            why: 'शीट टैब बनाने, पंक्तियाँ जोड़ने और हेडर फ़ॉर्मेट करने के लिए।',
          },
          {
            name: 'Gmail',
            how: 'Credentials → Connect Gmail चुनें और Gmail अनुमति बॉक्स को टिक करें।',
            why: 'सुरक्षित ईमेल ड्राफ्ट बनाने या सारांश तैयार करने के लिए।',
          },
          {
            name: 'GitHub व Gemini',
            how: 'GitHub के लिए github.com/settings/tokens से Personal Access Token और Gemini के लिए AI Studio कुंजी जोड़ें।',
            why: 'GitHub डेटा पढ़ने और Gemini AI से सारांश बनाने के लिए।',
          },
        ],
        reconnectNote: 'टोकन समाप्त होने पर Credentials पेज पर "Reconnect" दबाकर फिर से अनुमति दें।',
      },
      running: {
        title: '3. वर्कफ़्लो चलाना और शेड्यूल करना',
        intro: 'लाइव चलाने से पहले Simulate से सुरक्षित परीक्षण कर सकते हैं।',
        items: [
          { mode: 'Simulate', desc: 'बिना असली डेटा बदले सभी चरणों की जांच करता है।' },
          { mode: 'Run Workflow', desc: 'बैकग्राउंड कतार में लाइव वर्कफ़्लो चलाता है और लॉग दिखाता है।' },
          { mode: 'Activate', desc: 'आपके टाइमज़ोन के अनुसार तय समय पर ऑटोमैटिक चलता है।' },
        ],
      },
      doctor: {
        title: '4. Workflow Doctor और ऑटो-हीलिंग',
        intro: 'FlowForge गलत फ़ील्ड नाम, स्पेस वाले शीट रेंज और एक्सप्रेशन को अपने आप ठीक करता है।',
        bullets: [
          'हर सुधार से पहले पुराना वर्ज़न स्नैपशॉट सुरक्षित रखा जाता है।',
          'अकाउंट रीकनेक्ट की जरूरत होने पर स्पष्ट निर्देश और बटन दिखाया जाता है।',
        ],
      },
      commonProblems: {
        title: '5. सामान्य समस्याएँ और समाधान',
        items: [
          {
            problem: 'क्रेडेंशियल एक्सपायर या Missing Scopes',
            fix: 'Credentials में Reconnect दबाएं और सभी अनुमतियाँ स्वीकार करें।',
            href: '/credentials',
            cta: 'Credentials खोलें',
          },
          {
            problem: 'Gemini 503 (ज़्यादा लोड)',
            fix: 'FlowForge अपने आप 3 बार पुनः प्रयास करता है और उपलब्ध बैकअप मॉडल चुनता है।',
            href: '/workflows',
            cta: 'Workflows खोलें',
          },
        ],
      },
      faq: {
        title: '6. अक्सर पूछे जाने वाले प्रश्न और गोपनीयता',
        items: [
          {
            q: 'क्या मेरे टोकन अन्य उपयोगकर्ताओं को दिखते हैं?',
            a: 'नहीं। सभी टोकन AES-256-GCM एन्क्रिप्टेड हैं और लॉग्स में छिपाए जाते हैं।',
          },
        ],
      },
    },
  },
  bn: {
    title: 'FlowForge AI ব্যবহার নির্দেশিকা',
    subtitle: 'কোনো কোড ছাড়াই সহজে অটোমেশন তৈরি, কানেক্ট এবং চালানোর গাইড।',
    checklistTitle: 'প্রথম ৩টি ধাপ',
    tocTitle: 'দ্রুত নেভিগেশন',
    steps: [
      { label: '১. আপনার অ্যাকাউন্ট বা API কী যোগ করুন', href: '/credentials', cta: 'Credentials খুলুন' },
      { label: '২. AI দিয়ে প্রথম ওয়ার্কফ্লো তৈরি করুন', href: '/workflows', cta: 'Workflows খুলুন' },
      { label: '৩. Simulate করে দেখুন এবং Run করুন', href: '/executions', cta: 'Executions দেখুন' },
    ],
    sections: {
      gettingStarted: {
        title: '১. শুরু করুন',
        intro: 'অ্যাকাউন্ট তৈরি করার সাথে সাথে আপনার ব্যক্তিগত ওয়ার্কস্পেস তৈরি হয়। আপনার সব ডেটা ও ক্রেডেনশিয়াল শুধু আপনার ওয়ার্কস্পেসেই সুরক্ষিত থাকে।',
        bullets: [
          'Workflows-এ গিয়ে "Generate with AI" বাটনে ক্লিক করুন।',
          'সহজ বাংলা, হিন্দি বা ইংরেজিতে লিখুন আপনি কী অটোমেট করতে চান।',
          'তৈরি হওয়ার পর ড্রাফট সেভ হবে এবং আপনি প্রিভিউ দেখে বা সরাসরি এডিটরে খুলতে পারবেন।',
        ],
        promptsTitle: 'উদাহরণ প্রম্পট',
        prompts: [
          'প্রতিদিন সকালে GitHub issues এনে Google Sheet এ রাখো',
          'Every morning, fetch open GitHub issues from owner/repo and save title, state, created_at, and html_url to a Google Sheet tab named GitHub Issues.',
        ],
      },
      credentials: {
        title: '২. ক্রেডেনশিয়াল যোগ এবং রিকানেক্ট করা',
        intro: 'প্রতিটি ব্যবহারকারী নিজের অ্যাকাউন্ট কানেক্ট করেন। সব টোকেন AES-256-GCM দিয়ে এনক্রিপ্টেড থাকে।',
        items: [
          {
            name: 'Google Sheets',
            how: 'Credentials → Connect Google Sheets-এ ক্লিক করে Google অনুমতি দিন।',
            why: 'নতুন ট্যাব তৈরি, সারি যোগ এবং হেডার ফরম্যাট করার জন্য।',
          },
          {
            name: 'Gmail',
            how: 'Credentials → Connect Gmail বেছে নিন এবং Gmail অনুমতি চেকবক্সে টিক দিন।',
            why: 'ড্রাফট তৈরি বা ইমেল সারাংশ তৈরির জন্য।',
          },
          {
            name: 'GitHub ও Gemini',
            how: 'GitHub-এর জন্য github.com/settings/tokens থেকে Personal Access Token এবং AI Studio থেকে Gemini API কী যোগ করুন।',
            why: 'GitHub ইস্যু পড়া ও AI সারাংশ তৈরির জন্য।',
          },
        ],
        reconnectNote: 'টোকেনের মেয়াদ শেষ হলে Credentials পেজে "Reconnect" চাপুন।',
      },
      running: {
        title: '৩. ওয়ার্কফ্লো চালানো ও শিডিউল করা',
        intro: 'লাইভ রান করার আগে Simulate দিয়ে নিরাপদে পরীক্ষা করতে পারেন।',
        items: [
          { mode: 'Simulate', desc: 'কোনো বাইরের পরিবর্তন ছাড়াই প্রতিটি ধাপ পরীক্ষা করে।' },
          { mode: 'Run Workflow', desc: 'ব্যাকগ্রাউন্ড কিউতে ওয়ার্কফ্লো চালায় ও লগ দেখায়।' },
          { mode: 'Activate', desc: 'আপনার টাইমজোন অনুযায়ী নির্ধারিত সময়ে স্বয়ংক্রিয়ভাবে চলে।' },
        ],
      },
      doctor: {
        title: '৪. Workflow Doctor ও স্বয়ংক্রিয় সমাধান',
        intro: 'FlowForge ভুল ফিল্ড নাম, স্পেসযুক্ত শিট রেঞ্জ ও এক্সপ্রেশন নিজেই ঠিক করে নেয়।',
        bullets: [
          'প্রতিটি মেরামতের আগে আগের ভার্সন স্ন্যাপশট সংরক্ষিত থাকে।',
          'অ্যাকাউন্ট রিকানেক্ট প্রয়োজন হলে স্পষ্ট বার্তা ও বাটন দেখায়।',
        ],
      },
      commonProblems: {
        title: '৫. সাধারণ সমস্যা ও সমাধান',
        items: [
          {
            problem: 'টোকেনের মেয়াদ শেষ বা Missing Scopes',
            fix: 'Credentials পেজে গিয়ে Reconnect চাপুন এবং সব অনুমতি চেক করুন।',
            href: '/credentials',
            cta: 'Credentials খুলুন',
          },
          {
            problem: 'Gemini 503 (বেশি লোড)',
            fix: 'FlowForge স্বয়ংক্রিয়ভাবে ৩ বার রিট্রাই করে এবং বিকল্প মডেল ব্যবহার করে।',
            href: '/workflows',
            cta: 'Workflows খুলুন',
          },
        ],
      },
      faq: {
        title: '৬. প্রশ্নোত্তর ও গোপনীয়তা',
        items: [
          {
            q: 'আমার টোকেন কি অন্য ব্যবহারকারীরা দেখতে পায়?',
            a: 'না। সব ক্রেডেনশিয়াল AES-256-GCM এনক্রিপ্টেড এবং লগ থেকে গোপন রাখা হয়।',
          },
        ],
      },
    },
  },
};

export function GuideContent({ isSignedIn }: { isSignedIn: boolean }) {
  const { guideLang, setGuideLang } = useApp();
  const t = COPY[guideLang];
  const toc = TOC_ITEMS[guideLang];

  React.useEffect(() => {
    if (typeof window === 'undefined' || !window.location.hash) return;
    const id = window.location.hash.slice(1);
    const el = document.getElementById(id);
    if (el) {
      setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    }
  }, []);

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-12">
      {/* Header + Language Toggle */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Badge tone="violet">How to Use</Badge>
            <Link
              href={isSignedIn ? '/dashboard' : '/'}
              className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {isSignedIn ? 'Back to Dashboard' : 'Back to Home'}
            </Link>
          </div>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">{t.title}</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">{t.subtitle}</p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-1">
          {(['en', 'hi', 'bn'] as GuideLanguage[]).map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => setGuideLang(code)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                guideLang === code
                  ? 'bg-violet-500 text-white'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {LANG_LABELS[code]}
            </button>
          ))}
        </div>
      </div>

      {/* Table of Contents */}
      <Card className="p-4">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
          {t.tocTitle}
        </p>
        <div className="flex flex-wrap gap-2">
          {toc.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              className="rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 text-xs text-[var(--text)] hover:border-violet-500/40 hover:text-violet-400"
            >
              {item.label}
            </a>
          ))}
        </div>
      </Card>

      {/* First-Run Checklist */}
      <Card className="p-5">
        <div className="mb-3 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-semibold">{t.checklistTitle}</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {t.steps.map((step) => (
            <Link
              key={step.href}
              href={isSignedIn ? step.href : `/login?callbackUrl=${encodeURIComponent(step.href)}`}
              className="flex flex-col justify-between rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 text-xs transition-colors hover:border-violet-500/40"
            >
              <span className="font-medium">{step.label}</span>
              <span className="mt-2 inline-flex items-center gap-1 text-[11px] text-violet-400">
                {step.cta} <ArrowRight className="h-3 w-3" />
              </span>
            </Link>
          ))}
        </div>
      </Card>

      {/* Section 1: Getting Started */}
      <section id="getting-started" className="scroll-mt-20">
        <Card className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-400" />
            <h2 className="text-base font-semibold">{t.sections.gettingStarted.title}</h2>
          </div>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            {t.sections.gettingStarted.intro}
          </p>
          <ul className="list-disc space-y-1.5 pl-5 text-xs text-[var(--text)]">
            {t.sections.gettingStarted.bullets.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <div className="rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              {t.sections.gettingStarted.promptsTitle}
            </p>
            <div className="space-y-2">
              {t.sections.gettingStarted.prompts.map((p) => (
                <p key={p} className="rounded bg-[var(--surface)] px-2.5 py-2 font-mono text-[11px]">
                  {p}
                </p>
              ))}
            </div>
          </div>
        </Card>
      </section>

      {/* Section 2: Credentials */}
      <section id="credentials" className="scroll-mt-20">
        <Card className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-amber-400" />
            <h2 className="text-base font-semibold">{t.sections.credentials.title}</h2>
          </div>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            {t.sections.credentials.intro}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {t.sections.credentials.items.map((item) => (
              <div
                key={item.name}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs"
              >
                <p className="font-semibold">{item.name}</p>
                <p className="mt-1 text-[var(--text)]">{item.how}</p>
                <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">{item.why}</p>
              </div>
            ))}
          </div>
          <p className="rounded-md border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            {t.sections.credentials.reconnectNote}
          </p>
        </Card>
      </section>

      {/* Section 3: Running Workflows */}
      <section id="running" className="scroll-mt-20">
        <Card className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <Play className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-semibold">{t.sections.running.title}</h2>
          </div>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            {t.sections.running.intro}
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            {t.sections.running.items.map((item) => (
              <div
                key={item.mode}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs"
              >
                <p className="font-semibold">{item.mode}</p>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">{item.desc}</p>
              </div>
            ))}
          </div>
        </Card>
      </section>

      {/* Section 4: Workflow Doctor */}
      <section id="doctor" className="scroll-mt-20">
        <Card className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-sky-400" />
            <h2 className="text-base font-semibold">{t.sections.doctor.title}</h2>
          </div>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            {t.sections.doctor.intro}
          </p>
          <ul className="list-disc space-y-1.5 pl-5 text-xs">
            {t.sections.doctor.bullets.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </Card>
      </section>

      {/* Section 5: Common Problems */}
      <section id="troubleshooting" className="scroll-mt-20">
        <Card className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-400" />
            <h2 className="text-base font-semibold">{t.sections.commonProblems.title}</h2>
          </div>
          <div className="space-y-2.5">
            {t.sections.commonProblems.items.map((item) => {
              const isExternal = item.href.startsWith('http');
              const targetHref = isExternal
                ? item.href
                : isSignedIn
                  ? item.href
                  : `/login?callbackUrl=${encodeURIComponent(item.href)}`;
              return (
                <div
                  key={item.problem}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{item.problem}</p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{item.fix}</p>
                  </div>
                  {isExternal ? (
                    <a href={targetHref} target="_blank" rel="noreferrer">
                      <Button size="sm" variant="outline">
                        {item.cta}
                      </Button>
                    </a>
                  ) : (
                    <Link href={targetHref}>
                      <Button size="sm" variant="outline">
                        {item.cta}
                      </Button>
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      </section>

      {/* Section 6: FAQ & Privacy */}
      <section id="faq" className="scroll-mt-20">
        <Card className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-semibold">{t.sections.faq.title}</h2>
          </div>
          <div className="space-y-3">
            {t.sections.faq.items.map((item) => (
              <div
                key={item.q}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs"
              >
                <p className="font-semibold">{item.q}</p>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">{item.a}</p>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-4 pt-1 text-xs">
            <Link href="/privacy" className="text-violet-400 hover:underline">
              Privacy Policy
            </Link>
            <Link href="/terms" className="text-violet-400 hover:underline">
              Terms of Service
            </Link>
            <Link href={isSignedIn ? '/dashboard' : '/'} className="text-violet-400 hover:underline">
              {isSignedIn ? 'Back to Dashboard' : 'Back to Home'}
            </Link>
          </div>
        </Card>
      </section>
    </div>
  );
}
