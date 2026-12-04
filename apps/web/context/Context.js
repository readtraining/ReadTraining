'use client'

import React from "react";
import { lineKey, maxDelegates, mergeAccount, mergeLines } from "@/lib/basket";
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
const BASKET_LINES = 100
const SAVE_AFTER_MS = 600

  export default function Context({ children }) {
    const [cartCourses, setCartCourses] = useState([])

    // The basket survives a refresh: read it once after mount (so the server and first client render match), then save every change.
    // `owner`: whose basket it is (the signed-in learner it was last kept for), so another person's leftover basket is never merged
    // into an account.
    const CART_KEY = "rt-cart"
    const cartLoaded = useRef(false)
    const owner = useRef(null)
    useEffect(() => {
        try {
            const saved = JSON.parse(window.localStorage.getItem(CART_KEY) || "null")
            if (saved) {
                owner.current = typeof saved.owner === "string" ? saved.owner : null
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
    // once the account's basket has loaded, so an API outage never overwrites it with an empty one. Signing out empties this
    // browser's basket (it stays on the account), so a shared computer doesn't show it to the next person.
    const person = useAuthUser() // undefined while it is checked, null when signed out
    const utils = api.useUtils()
    const saveBasket = api.me.basket.save.useMutation()
    const account = useRef({ id: null, ready: false })
    const saveTimer = useRef(null)
    const savePending = useRef(false) // a change not yet saved: this browser's copy is the newer one
    const fromAccount = useRef(false) // the basket was just set from the account: nothing to save back
    useEffect(() => {
        if (person === undefined || !cartLoaded.current) return
        if (!person) {
            const wasMine = account.current.id || owner.current
            account.current = { id: null, ready: false }
            clearTimeout(saveTimer.current)
            if (wasMine) {
                owner.current = null
                setCartCourses([])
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
                owner.current = person.id
                account.current.ready = true
                const saved = cleanLines(items)
                if (guest) setCartCourses((here) => (here.length ? mergeAccount(here, saved) : (fromAccount.current = true, saved)))
                else {
                    fromAccount.current = true
                    setCartCourses(saved)
                }
            })
            .catch(() => {}) // not reachable: this browser's basket keeps working, and nothing is saved to the account this visit
    }, [person, utils])
    // a tab coming back into view: the account's basket again (unless this tab has a change still to save)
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
        return () => document.removeEventListener("visibilitychange", onShow)
    }, [person, utils])

    useEffect(() => {
        if (!cartLoaded.current) return
        try {
            window.localStorage.setItem(CART_KEY, JSON.stringify({ owner: owner.current, courses: cartCourses }))
        } catch {}
        if (!account.current.ready) return
        // the basket was just set from the account: it already holds this, so nothing is sent back
        if (fromAccount.current) {
            fromAccount.current = false
            return
        }
        clearTimeout(saveTimer.current)
        const items = cartCourses.slice(0, BASKET_LINES)
        savePending.current = true
        saveTimer.current = setTimeout(() => {
            saveBasket.mutate({ items }, { onSettled: () => { savePending.current = false } })
        }, SAVE_AFTER_MS)
    }, [cartCourses]) // eslint-disable-line react-hooks/exhaustive-deps -- saveBasket.mutate is stable
    useEffect(() => () => clearTimeout(saveTimer.current), [])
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
        const had = existing ? (Number(existing.quantity) || 1) : 0
        const places = maxDelegates(existing ?? found)
        const total = Math.min(places, had + wanted)
        setCartCourses(pre=>pre.some((elm)=>lineKey(elm) === lineKey(item)) ? pre.map((elm)=>lineKey(elm) === lineKey(item) ? {...elm,quantity:Math.min(maxDelegates(elm),(Number(elm.quantity) || 1) + quantity)} : elm) : mergeLines([...pre,item]))
        return { line: item, merged: Boolean(existing), quantity: total, capped: total < had + wanted, places }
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