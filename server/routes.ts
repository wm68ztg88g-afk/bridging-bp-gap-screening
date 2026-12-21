import type { Express, Request, Response, NextFunction } from "express";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { storage } from "./storage";
import { insertScreeningSchema, insertVolunteerSchema, updateOutcomeSchema, setTestSchema, insertDeclineSchema, deleteOneSchema, deleteManySchema } from "@shared/schema";
import { knownHtnBoolean, knownHtnLabel } from "@shared/uptake";
import { needsReason, NOT_REVIEWED, isOverdue, seenError, daysToSeen } from "@shared/followup";
import { sendBandAlert } from "./alerts";
import { participantAdvice, needsContactRoute, isRedNoContact, isNoContactFlag } from "@shared/participant-advice";
import { classifyBp, BP_PROTOCOL_VERSION } from "@shared/bp-protocol";
import { emhipLabel } from "@shared/emhip";
import type { Volunteer } from "@shared/schema";
import { waitMessage } from "@shared/attempt-limit";
import {
  adminAttempts, volunteerAttempts, callerId, sameSecret, startAdminSession, useAdminSession, endAdminSession,
} from "./access";

// Never ship a fallback admin credential. Configure this in the server runtime
// environment before publishing.
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD?.trim();

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!ADMIN_PASSWORD) {
    return res.status(503).json({ message: "Admin access is not configured." });
  }
  // Only the pass issued at sign-in is accepted, and only in a header, so
  // neither it nor the password ever appears in a web address.
  if (!useAdminSession((req.header("x-admin-token") || "").trim())) {
    return res.status(401).json({ message: "Please sign in again." });
  }
  next();
}

// Checks the admin password, counting wrong tries towards the limit.
function passwordProblem(req: Request, password: string): { status: number; message: string } | null {
  const caller = callerId(req);
  const wait = adminAttempts.waitMinutes(caller);
  if (wait) return { status: 429, message: waitMessage(wait) };
  if (!ADMIN_PASSWORD || !sameSecret(password.trim(), ADMIN_PASSWORD)) {
    adminAttempts.recordFailure(caller);
    return { status: 401, message: "Incorrect password." };
  }
  return null;
}

// Finds an active volunteer by access code. Wrong codes count towards the
// limit; once it is reached every code is refused until the wait is over.
async function checkVolunteer(req: Request, res: Response, code: string, message: string): Promise<Volunteer | null> {
  const caller = callerId(req);
  const wait = volunteerAttempts.waitMinutes(caller);
  if (wait) {
    res.status(429).json({ message: waitMessage(wait) });
    return null;
  }
  const volunteer = code ? await storage.getVolunteerByCode(code) : undefined;
  if (!volunteer || !volunteer.active) {
    volunteerAttempts.recordFailure(caller);
    res.status(401).json({ message });
    return null;
  }
  return volunteer;
}

async function requireVolunteer(req: Request, res: Response, next: NextFunction) {
  const code = (req.header("x-volunteer-code") || "").trim();
  if (await checkVolunteer(req, res, code, "A valid volunteer access code is required.")) next();
}

// Today's date in the UK, as YYYY-MM-DD.
function londonDate(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(d);
}

function csvEscape(v: unknown) {
  let s = v === null || v === undefined ? "" : String(v);
  // Prevent spreadsheet formula injection when opened in Excel/Sheets.
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function computeBmi(heightCm: number, weightKg: number) {
  const heightM = heightCm / 100;
  return Math.round((weightKg / (heightM * heightM)) * 10) / 10;
}

export async function registerRoutes(httpServer: Server, app: Express): Promise<Server> {
  // -------------------------------------------------------------------
  // Volunteer login — validates a personal access code
  // -------------------------------------------------------------------
  app.post("/api/volunteer/login", async (req, res) => {
    const code = (req.body?.code || "").toString().trim();
    if (!code) return res.status(400).json({ message: "Enter your access code." });
    const volunteer = await checkVolunteer(req, res, code, "Access code not recognised. Please check with your coordinator.");
    if (!volunteer) return;
    res.json({ id: volunteer.id, name: volunteer.name, code: volunteer.code });
  });

  // -------------------------------------------------------------------
  // Duplicate check (soft warning, not a hard block)
  // -------------------------------------------------------------------
  // POST, so the name and date of birth are never part of a web address.
  app.post("/api/screenings/check-duplicate", requireVolunteer, async (req, res) => {
    const name = (req.body?.name || "").toString();
    const dob = (req.body?.dob || "").toString();
    if (!name || !dob) return res.json({ duplicate: false });
    const existing = await storage.findPossibleDuplicate(name, dob);
    res.json({ duplicate: !!existing, existingDate: existing?.screeningDate });
  });

  // -------------------------------------------------------------------
  // Create screening record
  // -------------------------------------------------------------------
  app.post("/api/screenings", async (req, res) => {
    const parsed = insertScreeningSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({ message: "Please check the form for missing or invalid fields.", issues: parsed.error.issues });
    }
    const data = parsed.data;

    const volunteer = await checkVolunteer(req, res, data.volunteerCode, "Your access code is no longer valid. Please log in again.");
    if (!volunteer) return;

    const avgSystolic = Math.round((data.bp2Systolic + data.bp3Systolic) / 2);
    const avgDiastolic = Math.round((data.bp2Diastolic + data.bp3Diastolic) / 2);
    const bmi = data.heightCm !== null && data.weightKg !== null ? computeBmi(data.heightCm, data.weightKg) : null;
    const bmiEstimated = bmi !== null && (data.heightMethod !== "Measured" || data.weightMethod !== "Measured");
    const { category, urgent } = classifyBp(avgSystolic, avgDiastolic);
    const advice = participantAdvice({
      systolic: avgSystolic, diastolic: avgDiastolic, pregnant: data.pregnant, noContactRoute: data.noContactRoute,
      contactViaGp: data.contactViaGp, registeredWithGp: data.registeredWithGp,
    });

    // Amber/red outside pregnancy: the SGH team must be able to reach them,
    // or the volunteer must have recorded that no contact route was given.
    const hasContact = !!data.phone || !!data.email || !!data.altContact;
    if (needsContactRoute(category, data.pregnant) && !hasContact && !data.noContactRoute && !data.contactViaGp) {
      return res.status(422).json({ message: "Add a phone number, email or other contact, or record how follow-up will happen." });
    }

    const { volunteerCode, ...rest } = data;

    const record = await storage.createScreening({
      ...rest,
      volunteerId: volunteer.id,
      volunteerName: volunteer.name,
      avgSystolic,
      avgDiastolic,
      bmi,
      bmiEstimated,
      advicePathway: advice.pathway,
      knownHypertension: knownHtnBoolean(data.knownHypertensionStatus),
      bpCategory: category,
      urgentFlag: urgent,
      outcome: "Not yet reviewed",
      createdAt: new Date().toISOString(),
    });

    res.status(201).json(record);

    // Fire-and-forget: alert the clinical lead for amber/red. No patient details.
    void sendBandAlert(category, record.hubLocation, new Date(record.createdAt), {
      noContact: !!data.noContactRoute, pregnant: data.pregnant,
    });
  });

  // -------------------------------------------------------------------
  // Admin: list / export / outcome update — all require the admin password
  // -------------------------------------------------------------------
  app.post("/api/admin/login", (req, res) => {
    if (!ADMIN_PASSWORD) {
      return res.status(503).json({ message: "Admin access is not configured." });
    }
    const problem = passwordProblem(req, (req.body?.password || "").toString());
    if (problem) return res.status(problem.status).json({ message: problem.message });
    res.json({ token: startAdminSession() });
  });

  app.post("/api/admin/logout", requireAdmin, (req, res) => {
    endAdminSession((req.header("x-admin-token") || "").trim());
    res.json({ ok: true });
  });

  app.get("/api/admin/screenings", requireAdmin, async (_req, res) => {
    const rows = await storage.listScreenings();
    res.json(rows);
  });

  app.get("/api/admin/screenings/export.csv", requireAdmin, async (_req, res) => {
    const rows = await storage.listScreenings();
    const headers = [
      "id", "screeningDate", "volunteerName", "hubLocation",
      "patientName", "dob", "sex", "ethnicity", "postcode", "phone",
      "preferredLanguage", "interpreterNeeded", "registeredWithGp", "gpPractice",
      "bp1Systolic", "bp1Diastolic", "bp2Systolic", "bp2Diastolic", "bp3Systolic", "bp3Diastolic",
      "avgSystolic", "avgDiastolic", "heartRate", "heightCm", "weightKg", "waistCm", "bmi",
      "knownHypertension", "currentMedications", "otherConditions", "smokingStatus", "familyHistoryHtn",
      "consentToContact", "consentGpContact", "bpCategory", "urgentFlag", "outcome", "outcomeNotes", "notes",
      "currentProgrammeBand", "currentProgrammeAdvice", "currentProgrammeVersion",
      "enrolledWithEmhip",
      "resultOutcome", "contactAttempts", "firstActionAt", "outcomeUpdatedAt", "overdue", "isTest",
      "heightMethod", "weightMethod", "waistDeclined", "bmiEstimated",
      "symptomsReported", "pregnant", "advicePathway", "email", "altContact", "contactViaGp", "noContactRoute",
      "lastBpCheck", "checkedBefore", "noContactFlag",
      "knownHypertensionStatus",
      "seenPlace", "bookedFor", "seenOn", "daysToSeen",
    ];
    const escape = (v: unknown) => {
      let s = v === null || v === undefined ? "" : String(v);
      // Prevent spreadsheet formula injection when an untrusted field is
      // opened in Excel/Sheets after export.
      if (/^[=+\-@]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const lines = [headers.join(",")];
    for (const r of rows) {
      const band = classifyBp(r.avgSystolic, r.avgDiastolic);
      const current = { ...band, advice: participantAdvice({ systolic: r.avgSystolic, diastolic: r.avgDiastolic, pregnant: r.pregnant, noContactRoute: r.noContactRoute, contactViaGp: r.contactViaGp, registeredWithGp: r.registeredWithGp }).advice };
      const exportRow = {
        ...r,
        enrolledWithEmhip: emhipLabel(r.enrolledWithEmhip),
        knownHypertensionStatus: knownHtnLabel(r.knownHypertensionStatus, r.knownHypertension),
        currentProgrammeBand: current.category,
        currentProgrammeAdvice: current.advice,
        currentProgrammeVersion: BP_PROTOCOL_VERSION,
        overdue: isOverdue(current.category, r.outcome, r.createdAt) ? "Yes" : "No",
        isTest: r.isTest ? "Yes" : "No",
        daysToSeen: daysToSeen(r.screeningDate, r.seenOn),
        noContactFlag: isRedNoContact(band.category, r.noContactRoute, r.pregnant)
          ? "RED - NO CONTACT DETAILS - told to attend Medical SDEC next morning"
          : isNoContactFlag(band.category, r.noContactRoute, r.pregnant) ? "AMBER - NO CONTACT DETAILS - told to see GP" : "",
      };
      lines.push(headers.map((h) => escape((exportRow as any)[h])).join(","));
    }
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="bp-gap-screenings-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(lines.join("\n"));
  });

  app.patch("/api/admin/screenings/:id/outcome", requireAdmin, async (req, res) => {
    const parsed = updateOutcomeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ message: "Invalid follow-up update." });
    const id = Number(req.params.id);
    const existing = await storage.getScreening(id);
    if (!existing) return res.status(404).json({ message: "Record not found." });

    const band = classifyBp(existing.avgSystolic, existing.avgDiastolic).category;
    const { outcome, resultOutcome, contactAttempts, outcomeNotes } = parsed.data;
    const notes = outcomeNotes !== undefined ? outcomeNotes.trim() : (existing.outcomeNotes ?? "");
    if (needsReason(band, outcome) && !notes) {
      return res.status(422).json({ message: "Add a reason when marking an amber or red record as needing no action." });
    }
    const seenPlace = parsed.data.seenPlace !== undefined ? parsed.data.seenPlace : existing.seenPlace;
    const bookedFor = parsed.data.bookedFor !== undefined ? parsed.data.bookedFor || null : existing.bookedFor;
    const seenOn = parsed.data.seenOn !== undefined ? parsed.data.seenOn || null : existing.seenOn;
    const dateProblem = seenError({ outcome, seenPlace, bookedFor, seenOn }, existing.screeningDate);
    if (dateProblem) return res.status(422).json({ message: dateProblem });

    const now = new Date().toISOString();
    const updated = await storage.updateFollowUp(id, {
      outcome,
      ...(resultOutcome !== undefined ? { resultOutcome } : {}),
      ...(contactAttempts !== undefined ? { contactAttempts } : {}),
      outcomeNotes: notes || null,
      seenPlace, bookedFor, seenOn,
      outcomeUpdatedAt: now,
      // First time the record leaves "Not yet reviewed" is when follow-up started.
      ...(!existing.firstActionAt && outcome !== NOT_REVIEWED ? { firstActionAt: now } : {}),
    });
    res.json(updated);
  });

  app.patch("/api/admin/screenings/:id/test", requireAdmin, async (req, res) => {
    const parsed = setTestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ message: "Invalid value." });
    const updated = await storage.updateFollowUp(Number(req.params.id), { isTest: parsed.data.isTest });
    if (!updated) return res.status(404).json({ message: "Record not found." });
    res.json(updated);
  });

  // -------------------------------------------------------------------
  // Permanent deletion
  // -------------------------------------------------------------------
  app.delete("/api/admin/screenings/:id", requireAdmin, async (req, res) => {
    if (!deleteOneSchema.safeParse(req.body).success) {
      return res.status(422).json({ message: "Type DELETE to confirm." });
    }
    const id = Number(req.params.id);
    const entry = Number.isInteger(id) ? await storage.deleteScreening(id) : undefined;
    if (!entry) return res.status(404).json({ message: "Record not found." });
    res.json(entry);
  });

  app.post("/api/admin/delete-records", requireAdmin, async (req, res) => {
    const parsed = deleteManySchema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ message: "Type the words exactly as shown, and enter your password." });
    const problem = passwordProblem(req, parsed.data.password);
    // 403, not 401: a mistyped password here must not sign the admin out.
    if (problem) return res.status(problem.status === 401 ? 403 : problem.status).json({ message: problem.message });
    res.json(await storage.deleteRecords(parsed.data.scope));
  });

  app.get("/api/admin/deletions", requireAdmin, async (_req, res) => {
    res.json(await storage.listDeletions());
  });

  // -------------------------------------------------------------------
  // Declined offers — anonymous count of people offered a check who said no
  // -------------------------------------------------------------------
  app.post("/api/declines", async (req, res) => {
    const parsed = insertDeclineSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({ message: "Please choose a location. The reason must be under 300 characters." });
    }
    const volunteer = await checkVolunteer(req, res, parsed.data.volunteerCode, "Your access code is no longer valid. Please log in again.");
    if (!volunteer) return;
    const now = new Date();
    const record = await storage.createDecline({
      volunteerId: volunteer.id,
      volunteerName: volunteer.name,
      hubLocation: parsed.data.hubLocation,
      offerDate: londonDate(now),
      reason: parsed.data.reason?.trim() || null,
      createdAt: now.toISOString(),
    });
    res.status(201).json({ id: record.id });
  });

  app.get("/api/admin/declines", requireAdmin, async (_req, res) => {
    res.json(await storage.listDeclines());
  });

  app.get("/api/admin/declines/export.csv", requireAdmin, async (_req, res) => {
    const rows = await storage.listDeclines();
    const headers = ["id", "offerDate", "hubLocation", "volunteerName", "reason", "isTest", "createdAt"];
    const lines = [headers.join(",")];
    for (const r of rows) {
      const row = { ...r, isTest: r.isTest ? "Yes" : "No" } as Record<string, unknown>;
      lines.push(headers.map((h) => csvEscape(row[h])).join(","));
    }
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="bp-gap-declined-offers-${londonDate()}.csv"`);
    res.send(lines.join("\n"));
  });

  app.patch("/api/admin/declines/:id/test", requireAdmin, async (req, res) => {
    const parsed = setTestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ message: "Invalid value." });
    const updated = await storage.setDeclineTest(Number(req.params.id), parsed.data.isTest);
    if (!updated) return res.status(404).json({ message: "Record not found." });
    res.json(updated);
  });

  app.get("/api/admin/volunteers", requireAdmin, async (_req, res) => {
    res.json(await storage.listVolunteers());
  });

  app.post("/api/admin/volunteers", requireAdmin, async (req, res) => {
    const parsed = insertVolunteerSchema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ message: "Please provide a name and access code." });
    try {
      const created = await storage.createVolunteer(parsed.data);
      res.status(201).json(created);
    } catch (e) {
      res.status(400).json({ message: "That access code is already in use." });
    }
  });

  app.patch("/api/admin/volunteers/:id", requireAdmin, async (req, res) => {
    await storage.setVolunteerActive(Number(req.params.id), !!req.body?.active);
    res.json({ ok: true });
  });

  return httpServer;
}
