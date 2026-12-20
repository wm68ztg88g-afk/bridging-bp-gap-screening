import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SITE_OPTIONS } from "@shared/participant-advice";
import { DECLINE_REASON_MAX } from "@shared/uptake";
import { useStore } from "@/lib/store";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { BrandBanner } from "@/components/Logo";
import { ArrowLeft, Check, Loader2 } from "lucide-react";

const OTHER_SITE = "Other";

// Anonymous: records that someone was offered a check and said no.
// No name, date of birth or contact details are collected.
export default function RecordDecline() {
  const { volunteer } = useStore();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const [hub, setHub] = useState<string>(SITE_OPTIONS.length === 1 ? SITE_OPTIONS[0] : "");
  const [hubOther, setHubOther] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(0);

  useEffect(() => {
    if (!volunteer) navigate("/");
  }, [volunteer, navigate]);
  if (!volunteer) return null;

  const site = hub === OTHER_SITE ? hubOther.trim() : hub;

  async function submit() {
    if (!site) {
      toast({ title: "Choose the location first", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      await apiRequest("POST", "/api/declines", {
        volunteerCode: volunteer!.code,
        hubLocation: site,
        reason: reason.trim() || null,
      });
      setSaved((n) => n + 1);
      setReason("");
    } catch {
      toast({
        title: "Couldn't save",
        description: "Please try again, or tell your coordinator if this keeps happening.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-dvh bg-background px-4 py-6">
      <div className="w-full max-w-md mx-auto space-y-5">
        <BrandBanner title="Offered a check, said no" subtitle="No personal details are recorded" />

        {saved > 0 && (
          <div className="flex items-center gap-2 rounded-md border border-green-600/40 bg-green-50 p-3 text-sm text-green-950 dark:bg-green-950 dark:text-green-100" data-testid="text-decline-saved">
            <Check className="w-4 h-4 shrink-0" />
            Thank you, recorded{saved > 1 ? ` (${saved} this visit)` : ""}. You can record another below.
          </div>
        )}

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-lg">Someone didn't want a check</CardTitle>
            <CardDescription>
              Tap this each time you offer a check and the person says no. It helps us see how many people we reach.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Location *</Label>
              <Select value={hub} onValueChange={setHub}>
                <SelectTrigger data-testid="select-decline-hub"><SelectValue placeholder="Select location" /></SelectTrigger>
                <SelectContent>
                  {SITE_OPTIONS.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                  <SelectItem value={OTHER_SITE}>Other (type below)</SelectItem>
                </SelectContent>
              </Select>
              {hub === OTHER_SITE && (
                <Input data-testid="input-decline-hub-other" placeholder="Name of venue" value={hubOther}
                  onChange={(e) => setHubOther(e.target.value)} />
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="decline-reason">Reason they gave (optional)</Label>
              <Textarea id="decline-reason" data-testid="input-decline-reason" rows={2} maxLength={DECLINE_REASON_MAX}
                placeholder="e.g. no time today, had it checked recently"
                value={reason} onChange={(e) => setReason(e.target.value)} />
              <p className="text-xs text-muted-foreground">Please don't write their name or any personal details.</p>
            </div>
            <Button className="w-full h-12 text-base font-bold" onClick={submit} disabled={saving} data-testid="button-save-decline">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Record"}
            </Button>
          </CardContent>
        </Card>

        <Button variant="ghost" className="w-full gap-2" onClick={() => navigate("/")} data-testid="button-decline-back">
          <ArrowLeft className="w-4 h-4" /> Back
        </Button>
      </div>
    </div>
  );
}
