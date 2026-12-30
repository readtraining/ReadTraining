'use client'

import React from "react";
import { lineKey, maxDelegates, mergeAccount, mergeLines, BASKET_LINES } from "@/lib/basket";
import { forgetDetails } from "@/lib/checkoutAttempt";
import { isDay } from "@/lib/format";
import { useAuthUser } from "@/lib/auth/authClient";
import { api } from "@/lib/trpc/react";
import { useContext ,useEffect ,useRef ,useState } from "react";
const dataContext = React.createContext();
export const useContextElement = () => {

    return useContext(dataContext);
  };

// Lines read back from this browser or from the account (they could be from an older shape or edited by hand): a line from the
// old sample catalogue (course numbers below 1000, no address) can't be booked and is dropped, and so is one whose date isn't a real
// day; one saved with a course page package as an `add` on the date's price takes that package's price instead.
const cleanLines = (list) => {
    const fresh = (c) => (c.bundle?.add > 0 && !c.packages ? { ...c, price: Math.round((Number(c.price) + c.bundle.add) * 100) / 100, wasPrice: null, bundle: { key: c.bundle.key, name: c.bundle.name } } : c)
    return Array.isArray(list) ? mergeLines(list.filter((c) => c && typeof c === "object" && Number(c.id) >= 1000 && c.slug && (c.date == null || isDay(c.date))).map(fresh)) : []
}
// what the account keeps (API me.basket.save): at most 100 lines
// BASKET_LINES (lib/basket.js): what the account keeps (API me.basket)
const SAVE_AFTER_MS = 600
// a save that failed (no connection, the API down) is tried again after these waits, and when the browser is back online
const RETRY_MS = [5000, 15000, 30000, 60000]

  export default function Context({ children }) {
    const [cartCourses, setCartCourses] = useState([])

    // The basket survives a refresh: read it once after mount (so the server and first client render match), then save every change.
    // `owner`: whose basket it is (the signed-in learner it was last kept for), so another person's leftover basket is never merged
    // into an account.
    const CART_KEY = "rt-cart"
    // `unsaved`: a change made while signed in that hadn't reached the account when the page closed (a save that failed): on the
    // next visit this browser's copy is the newer one, and is sent rather than replaced.
    const cartLoaded = useRef(false)
    const owner = useRef(null)
    const unsavedAtLoad = useRef(false)
    // the saved basket was just read: the save below runs once before it is on screen (the state is still empty then), and must not
    // write that empty basket over it (a page left at that moment would lose the basket)
    const justRead = useRef(false)
    useEffect(() => {
        try {
            const saved = JSON.parse(window.localStorage.getItem(CART_KEY) || "null")
            if (saved) {
                owner.current = typeof saved.owner === "string" ? saved.owner : null
                unsavedAtLoad.current = saved.unsaved === true
                justRead.current = Array.isArray(saved.courses) && saved.courses.length > 0
                setCartCourses(cleanLines(saved.courses))
            }
        } catch {}
        cartLoaded.current = true
    }, [])

    // ---- the basket kept for a signed-in learner (M4-20: the brief's "kept for logged-in users between visits") ----
    // Once signed in, the account's saved basket is fetched. The account is the truth: only a GUEST basket in this browser (lines
    // added before signing in, no owner) is merged into it (lib/basket.js mergeAccount); a browser whose copy is already this
    // learner's takes the account's as it is, so a line removed in another browser never comes back from this one's old copy, and
    // another person's leftover basket is never merged. A tab coming back into view reads the account's basket again, so two open
    // devices don't overwrite each other with an old copy. Every change is saved to the account, 0.6 s after the last one, and only
    // once the account's basket has loaded, so an API outage never overwrites it with an empty one. A change counts as saved only
    // when its save, the latest, succeeds: saves go one at a time (an older one can't overwrite a newer), a failed one is tried
    // again, and until then the tab never takes the account's copy over its own. Signing out empties this browser's basket (it
    // stays on the account), so a shared computer doesn't show it to the next person.
    const person = useAuthUser() // undefined while it is checked, null when signed out
    const utils = api.useUtils()
    const saveBasket = api.me.basket.save.useMutation()
    const account = useRef({ id: null, ready: false })
    const saveTimer = useRef(null)
    const retryTimer = useRef(null)
    const savePending = useRef(false) // a change not yet saved: this browser's copy is the newer one
    const fromAccount = useRef(false) // the basket was just set from the account: nothing to save back
    const fromOtherTab = useRef(false) // the basket was just set from another tab's change: that tab saves it, this one keeps quiet
    const latest = useRef([]) // the basket as it is now (what a save sends)
    const saveSeq = useRef(0) // the latest change's number: only its save, succeeding, marks the basket saved
    const inFlight = useRef(false) // one save at a time
    const again = useRef(false) // a change came while a save was on its way: send the latest when it is back
    // this browser's copy, with whose it is and whether a change is still to reach the account
    const persist = () => {
        try {
            window.localStorage.setItem(CART_KEY, JSON.stringify({ owner: owner.current, unsaved: savePending.current, courses: latest.current }))
        } catch {}
    }
    const send = (seq, attempt) => {
        if (inFlight.current) { again.current = true; return }
        inFlight.current = true
        saveBasket.mutate({ items: latest.current.slice(0, BASKET_LINES) }, {
            onSuccess: () => {
                if (seq !== saveSeq.current) return // a newer change is waiting: it is sent below
                savePending.current = false
                persist()
            },
            onError: () => {
                if (seq !== saveSeq.current) return
                const wait = RETRY_MS[attempt]
                if (wait !== undefined) retryTimer.current = setTimeout(() => send(seq, attempt + 1), wait)
            },
            onSettled: () => {
                inFlight.current = false
                if (again.current) {
                    again.current = false
                    clearTimeout(retryTimer.current)
                    send(saveSeq.current, 0)
                }
            },
        })
    }
    const scheduleSave = () => {
        const seq = ++saveSeq.current
        clearTimeout(saveTimer.current)
        clearTimeout(retryTimer.current)
        savePending.current = true
        persist()
        saveTimer.current = setTimeout(() => send(seq, 0), SAVE_AFTER_MS)
    }
    useEffect(() => {
        if (person === undefined || !cartLoaded.current) return
        if (!person) {
            // this browser's basket is the account's only once the account answered (owner set then): a sign-in the server refused
            // before answering leaves a guest's basket as it was (QA, 7 Dec)
            const wasMine = owner.current
            account.current = { id: null, ready: false }
            clearTimeout(saveTimer.current)
            clearTimeout(retryTimer.current)
            savePending.current = false
            unsavedAtLoad.current = false
            if (wasMine) {
                owner.current = null
                setCartCourses([])
                forgetDetails() // what they typed at checkout goes with them, never shown to the next person in this tab
            }
            return
        }
        if (account.current.id === person.id) return
        // one fetch per sign-in (an effect run twice in development keeps the first): its answer is used only while the same person
        // is still signed in
        account.current = { id: person.id, ready: false }
        utils.me.basket.get
            .fetch(undefined, { staleTime: 0 })
            .then(({ items }) => {
                if (account.current.id !== person.id) return
                const guest = owner.current === null
                const mineUnsaved = owner.current === person.id && unsavedAtLoad.current
                unsavedAtLoad.current = false
                owner.current = person.id
                account.current.ready = true
                const saved = cleanLines(items)
                if (guest) setCartCourses((here) => (here.length ? mergeAccount(here, saved) : (fromAccount.current = true, saved)))
                // this learner's own copy with a change that never reached the account (its save failed): it is the newer one, so it
                // is sent, not replaced
                else if (mineUnsaved) scheduleSave()
                else {
                    fromAccount.current = true
                    setCartCourses(saved)
                }
            })
            .catch(() => {}) // not reachable: this browser's basket keeps working, and nothing is saved to the account this visit
    }, [person, utils])
    // a tab coming back into view, or its window clicked into (two windows side by side never hide): the account's basket again
    // (unless this tab has a change still to save), so a basket changed on another device isn't saved back over from here
    useEffect(() => {
        if (!person) return
        const onShow = () => {
            if (document.visibilityState !== "visible" || !account.current.ready || account.current.id !== person.id || savePending.current) return
            utils.me.basket.get
                .fetch(undefined, { staleTime: 0 })
                .then(({ items }) => {
                    if (account.current.id !== person.id || savePending.current) return
                    fromAccount.current = true
                    setCartCourses(cleanLines(items))
                })
                .catch(() => {})
        }
        document.addEventListener("visibilitychange", onShow)
        window.addEventListener("focus", onShow)
        return () => {
            document.removeEventListener("visibilitychange", onShow)
            window.removeEventListener("focus", onShow)
        }
    }, [person, utils])
    // Another tab of this browser changed the basket (its copy in localStorage, the same person's or both signed out): this tab takes
    // it at once, hidden or not, and drops any save of its own, so an old tab never shows courses removed or booked in another one,
    // nor saves them back to the account (QA, 10 Dec: three courses removed and one booked in a second tab came back from the first).
    // The tab that made the change saves it; a sign-in or sign-out is left to the auth change above.
    useEffect(() => {
        const onStorage = (e) => {
            if (e.key !== CART_KEY || e.storageArea !== window.localStorage || !cartLoaded.current) return
            let saved = null
            try {
                saved = JSON.parse(e.newValue || "null")
            } catch {
                return
            }
            const whose = typeof saved?.owner === "string" ? saved.owner : null
            if (whose !== owner.current) return
            const courses = cleanLines(saved?.courses)
            if (JSON.stringify(courses) === JSON.stringify(latest.current)) return
            clearTimeout(saveTimer.current)
            clearTimeout(retryTimer.current)
            saveSeq.current++ // a save of this tab's on its way is no longer the latest: it isn't tried again
            savePending.current = false
            fromOtherTab.current = true
            setCartCourses(courses)
        }
        window.addEventListener("storage", onStorage)
        return () => window.removeEventListener("storage", onStorage)
    }, [])

    useEffect(() => {
        if (!cartLoaded.current) return
        if (justRead.current) {
            justRead.current = false
            if (!cartCourses.length) return
        }
        latest.current = cartCourses
        // taken from another tab: it is already in localStorage and that tab saves it to the account
        if (fromOtherTab.current) {
            fromOtherTab.current = false
            return
        }
        persist()
        if (!account.current.ready) return
        // the basket was just set from the account: it already holds this, so nothing is sent back
        if (fromAccount.current) {
            fromAccount.current = false
            return
        }
        scheduleSave()
    }, [cartCourses]) // eslint-disable-line react-hooks/exhaustive-deps -- saveBasket.mutate is stable
    // back online with a change still to save: send it now
    useEffect(() => {
        const online = () => {
            if (!savePending.current || !account.current.ready) return
            clearTimeout(retryTimer.current)
            send(saveSeq.current, 0)
        }
        window.addEventListener("online", online)
        return () => window.removeEventListener("online", online)
    }, []) // eslint-disable-line react-hooks/exhaustive-deps -- send reads refs
    useEffect(() => () => { clearTimeout(saveTimer.current); clearTimeout(retryTimer.current) }, [])
    // A basket line is a course on one date (lib/basket.js lineKey): the same course can be added on two dates, never twice on one,
    // and a dated line replaces the course's undated one (mergeLines).
    const addCourseToCart = (id, course)=>{
        const found = course
        // the delegates chosen with the date (the dates pop-up's counter), 1 otherwise; the same date already in the basket gets them
        // added to its line, up to the date's places
        const wanted = Math.max(1, Number(found.quantity) || 1)
        const quantity = Math.min(maxDelegates(found), wanted)
        const item = {...found,quantity}
        // the same date (and package) already in the basket: its line grows; the answer says so, for the "Added to your basket"
        // panel (components/basket/AddedPanel.jsx): { line, merged, quantity, capped, places } (quantity: the line's delegates now;
        // capped: not every place asked for fitted, as the date has only `places`)
        const existing = cartCourses.find((elm)=>lineKey(elm) === lineKey(item))
        // a new line in a basket already holding BASKET_LINES: nothing is added, and the panel says so (never kept only here)
        if (!existing && cartCourses.length >= BASKET_LINES) return { line: item, full: true, merged: false, quantity, capped: false, places: maxDelegates(found) }
        const had = existing ? (Number(existing.quantity) || 1) : 0
        const places = maxDelegates(existing ?? found)
        const total = Math.min(places, had + wanted)
        setCartCourses(pre=>pre.some((elm)=>lineKey(elm) === lineKey(item)) ? pre.map((elm)=>lineKey(elm) === lineKey(item) ? {...elm,quantity:Math.min(maxDelegates(elm),(Number(elm.quantity) || 1) + quantity)} : elm) : mergeLines([...pre,item]))
        // `had`: the line's delegates before, so the panel can say how many were added (QA L-2)
        return { line: item, merged: Boolean(existing), had, quantity: total, capped: total < had + wanted, places }
    }
    // With a session id: is that date in the basket. Without: is the course in it on any date. With a package key (lib/basket.js
    // bundleOf): that date with that package ("" for none).
    const isAddedToCartCourses = (id, sessionId, bundleKey)=>{
        return cartCourses.some((elm)=>elm.id == id && (sessionId === undefined || (elm.sessionId || "") === sessionId) && (bundleKey === undefined || (elm.bundle?.key || "") === (bundleKey || "")))
    }
    const contextElement = {
        addCourseToCart,
        isAddedToCartCourses,
        cartCourses,
        setCartCourses,
      };
    return (
        <dataContext.Provider value={contextElement}>{children}</dataContext.Provider>
      );
  }