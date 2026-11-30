"use client"

import { useEffect, useId, useRef, useState, type MouseEvent } from "react"
import { Download } from "lucide-react"
import { Button } from "@/components/ui/button"
import { getButtonTexts, getPersonalInfo, isPlaceholderLink } from "@/lib/content/utils"
import { canNotifyResumeClick, notifyResumeClick } from "./resume-click"
import { cn } from "@/lib/utils"

const ABSOLUTE_URL_PATTERN = /^[a-z][a-z\d+.-]*:/i

function isCrossOriginUrl(url: string) {
    try {
        return new URL(url, window.location.href).origin !== window.location.origin
    } catch {
        return true
    }
}

interface DownloadResumeButtonProps {
    className?: string
}

/**
 * Content-driven resume download for the navigation.
 *
 * Same-origin files use the `download` attribute; cross-origin files open in a
 * new tab with a safe rel. Renders nothing when no usable resume URL is set.
 */
export function DownloadResumeButton({ className }: DownloadResumeButtonProps) {
    const [ready, setReady] = useState(false)
    const [shareDetails, setShareDetails] = useState(false)
    const verificationHost = useRef<HTMLDivElement>(null)
    const noticeId = useId()
    const { resumeUrl, resumeFileName } = getPersonalInfo()
    const label = getButtonTexts().downloadResume || "Download Resume"
    // A pure initial value keeps the server render and first hydration render
    // identical; the effect then resolves absolute same-origin URLs.
    const [isExternal, setIsExternal] = useState(() =>
        ABSOLUTE_URL_PATTERN.test(resumeUrl ?? "")
    )

    useEffect(() => {
        setReady(canNotifyResumeClick)
        setIsExternal(resumeUrl ? isCrossOriginUrl(resumeUrl) : false)
    }, [resumeUrl])

    if (!resumeUrl || resumeUrl.trim() === "" || isPlaceholderLink(resumeUrl)) {
        return null
    }

    function handleActivation(event: MouseEvent<HTMLAnchorElement>) {
        const button = event.type === "auxclick" ? 1 : 0
        if (!ready || !event.isTrusted || event.defaultPrevented || event.button !== button) return
        if (verificationHost.current) {
            void notifyResumeClick(verificationHost.current, shareDetails).catch(() => {})
        }
    }

    return (
        <div className="relative flex flex-col items-stretch gap-1">
            <Button asChild className={cn(className)}>
                <a
                    href={resumeUrl}
                    {...(isExternal
                        ? { target: "_blank", rel: "noopener noreferrer" }
                        : { download: resumeFileName || "" })}
                    aria-describedby={ready ? noticeId : undefined}
                    onClick={handleActivation}
                    onAuxClick={handleActivation}
                >
                    <Download aria-hidden="true" />
                    <span>{label}</span>
                </a>
            </Button>
            {ready && (
                <details className="text-xs text-muted-foreground">
                    <summary id={noticeId} className="cursor-pointer rounded-sm focus-visible:outline-ring">
                        Emails Yash the click time
                    </summary>
                    <label className="absolute right-0 z-10 mt-2 flex w-64 max-w-full items-start gap-2 rounded-lg border bg-background p-3 text-foreground shadow-lg md:max-w-none">
                        <input type="checkbox" checked={shareDetails} autoComplete="off"
                            onChange={(event) => setShareDetails(event.target.checked)} />
                        Also share my approximate country, browser family, device type and screen-size category with Yash.
                    </label>
                </details>
            )}
            <div ref={verificationHost} className="absolute right-0 top-full z-20" />
        </div>
    )
}

export default DownloadResumeButton
