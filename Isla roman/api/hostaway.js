/*
  =====================================================
  ISLA ROMAN — HOSTAWAY API BRIDGE
  Vercel Serverless Function
  =====================================================
*/

const HOSTAWAY_BASE = 'https://api.hostaway.com/v1';
const ACCOUNT_ID    = process.env.HOSTAWAY_ACCOUNT_ID;
const API_KEY       = process.env.HOSTAWAY_API_KEY;

const CORS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type':                 'application/json',
};

async function getToken() {
  if (!API_KEY || !ACCOUNT_ID) throw new Error('HostAway credentials not configured.');
  const res = await fetch('https://api.hostaway.com/v1/accessTokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' },
    body: new URLSearchParams({ grant_type:'client_credentials', client_id:ACCOUNT_ID, client_secret:API_KEY, scope:'general' }).toString(),
  });
  if (!res.ok) { const t = await res.text(); throw new Error(`Auth failed ${res.status}: ${t}`); }
  const d = await res.json();
  return d.access_token;
}

async function haFetch(path, opts = {}) {
  const token = await getToken();
  const res = await fetch(`${HOSTAWAY_BASE}${path}`, {
    ...opts,
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', ...(opts.headers||{}) }
  });
  if (!res.ok) { const t = await res.text(); throw new Error(`HostAway ${res.status}: ${t}`); }
  return res.json();
}

function fmtListing(r) {
  const cc = (r.countryCode||'').toUpperCase(), st = (r.state||'').toUpperCase();
  const nameLower = (r.name||'').toLowerCase();
  const cityLower = (r.city||'').toLowerCase();
  let region='other', location=r.city||r.name||'Location on request';

  if(cc==='VI'||cc==='USVI'||(cc==='US'&&st==='VI')||
     cityLower.includes('thomas')||cityLower.includes('cowpet')||
     cityLower.includes('virgin')||nameLower.includes('st. thomas')||
     nameLower.includes('st thomas')){
    region='usvi'; location=r.city?`${r.city}, US Virgin Islands`:'US Virgin Islands';
  } else if(cc==='US'){
    region='oklahoma'; location=r.city?`${r.city}, USA`:'United States';
  } else if(cc==='GB'||cc==='UK'){
    region='uk'; location=r.city?`${r.city}, United Kingdom`:'United Kingdom';
  }

  const images = (r.images||r.listingImages||[]).map(i => {
    if (typeof i === 'string') return i;
    return i.url || i.original || i.large || i.largeThumbnail || i.medium || i.thumbnail || '';
  }).filter(Boolean);

  const rating = r.reviewsRatingAverage ? parseFloat(parseFloat(r.reviewsRatingAverage).toFixed(2)) : null;
  let tag=null;
  if(rating>=5.0) tag='5.0 Perfect';
  else if(rating>=4.8) tag='Top Rated';

  const amenityFields = [...(r.amenities||[]),...(r.listingAmenities||[]),...(r.propertyAmenities||[])];
  const ALIASES = {
    'ac':'Air Conditioning','a/c':'Air Conditioning','air conditioning':'Air Conditioning',
    'wifi':'WiFi','wi-fi':'WiFi','wireless internet':'WiFi','internet':'WiFi',
    'hot tub':'Hot Tub','jacuzzi':'Hot Tub','whirlpool':'Hot Tub',
    'bbq':'BBQ Grill','barbecue':'BBQ Grill','grill':'BBQ Grill',
    'washer':'Washer & Dryer','dryer':'Washer & Dryer','laundry':'Washer & Dryer',
    'tv':'Smart TV','smart tv':'Smart TV','netflix':'Smart TV',
    'parking':'Free Parking','free parking':'Free Parking',
  };
  const seen = new Set();
  const allAmenities = [];
  amenityFields.forEach(a => {
    const raw = typeof a === 'string' ? a.trim() : (a.amenityName||a.name||a.title||'').trim();
    if (!raw) return;
    const norm = ALIASES[raw.toLowerCase()] || raw;
    if (!seen.has(norm.toLowerCase())) { seen.add(norm.toLowerCase()); allAmenities.push(norm); }
  });

  const PRIORITY = ['Pool','Hot Tub','Ocean View','Beachfront','Beach Access','WiFi','Air Conditioning','Kitchen','BBQ Grill','Free Parking','Washer & Dryer','Smart TV','Gym','Spa','Pet Friendly','Fireplace','Balcony','Boat Dock'];
  const priorityAmenities = PRIORITY.filter(p => allAmenities.some(a => a.toLowerCase().includes(p.toLowerCase())));
  const otherAmenities = allAmenities.filter(a => !PRIORITY.some(p => a.toLowerCase().includes(p.toLowerCase())));
  const amenities = [...priorityAmenities, ...otherAmenities];

  return {
    id:r.id, name:r.name||'Property', description:r.description||'',
    location, region, guests:r.personCapacity||0, beds:r.bedroomsNumber||0, baths:r.bathroomsNumber||0,
    rating, reviewCount:r.reviewsCount||0, price:r.price||null, currency:r.currency||'USD',
    images, coverImage:images[0]||null, amenities, tag,
    checkInTime:r.checkInTime||'15:00', checkOutTime:r.checkOutTime||'10:00',
    minNights:r.minimumNights||1, lat:r.lat||null, lng:r.lng||null,
    propertyType:r.propertyType||'', maxGuests:r.personCapacity||0,
  };
}

module.exports = async function handler(req, res) {
  /* CORS preflight */
  if (req.method === 'OPTIONS') {
    Object.entries(CORS).forEach(([k,v]) => res.setHeader(k,v));
    return res.status(200).end();
  }

  Object.entries(CORS).forEach(([k,v]) => res.setHeader(k,v));

  const p = req.query || {};
  const action = p.action || 'listings';

  try {
    if (action === 'listings') {
      const data = await haFetch('/listings?limit=100&includeResources=1');
      const result = (data.result||[]).map(fmtListing);
      const rated = result.filter(l=>l.rating!==null);
      const avgRating = rated.length?(rated.reduce((s,l)=>s+l.rating,0)/rated.length).toFixed(1):null;
      return res.status(200).json({success:true,count:result.length,avgRating,listings:result});
    }

    if (action === 'listing') {
      if (!p.id) throw new Error('Missing id');
      const data = await haFetch(`/listings/${p.id}?includeResources=1`);
      return res.status(200).json({success:true,listing:fmtListing(data.result||data)});
    }

    if (action === 'availability') {
      if (!p.id||!p.start||!p.end) throw new Error('Missing id, start or end');
      const data = await haFetch(`/listings/${p.id}/calendar?startDate=${p.start}&endDate=${p.end}`);
      return res.status(200).json({success:true,calendar:data.result||[]});
    }

    if (action === 'pricing') {
      if (!p.id||!p.start||!p.end) throw new Error('Missing id, start or end');
      const data = await haFetch(`/listings/${p.id}/pricing?startDate=${p.start}&endDate=${p.end}&numberOfGuests=${p.guests||2}`);
      return res.status(200).json({success:true,pricing:data.result||data});
    }

    if (action === 'checkout-url') {
      if (req.method !== 'POST') throw new Error('POST required');
      let body = {};
      if (typeof req.body === 'string') body = JSON.parse(req.body);
      else body = req.body || {};

      const { listingId, checkIn, checkOut, guests, guestName, guestEmail, guestPhone } = body;
      if (!listingId||!checkIn||!checkOut) throw new Error('Missing required fields');

      const arrivalDate   = checkIn.split('T')[0].trim();
      const departureDate = checkOut.split('T')[0].trim();
      const nights        = Math.round((new Date(departureDate) - new Date(arrivalDate)) / (1000*60*60*24));
      const nameParts     = (guestName||'Guest').trim().split(' ');
      const firstName     = nameParts[0] || 'Guest';
      const lastName      = nameParts.slice(1).join(' ') || 'Guest';

      const inquiryData = {
        listingMapId:   parseInt(listingId),
        channelId:      2000,
        source:         'direct',
        arrivalDate,
        departureDate,
        numberOfGuests: parseInt(guests)||2,
        guestFirstName: firstName,
        guestLastName:  lastName,
        guestName:      `${firstName} ${lastName}`.trim(),
        guestEmail:     (guestEmail||'').trim(),
        guestPhone:     (guestPhone||'').trim(),
        guestNote:      `Direct booking via islaroman.com | Phone: ${(guestPhone||'').trim()}`,
        nights,
        status:         'inquiry',
      };

      const data        = await haFetch('/reservations', { method:'POST', body:JSON.stringify(inquiryData) });
      const reservation = data.result || data;
      let portalLink    = reservation.guestPortalLink || reservation.paymentUrl || null;

      if (!portalLink && reservation.id) {
        try {
          const full = await haFetch(`/reservations/${reservation.id}`);
          const fd   = full.result || full;
          portalLink = fd.guestPortalLink || fd.paymentUrl || null;
        } catch(e) { console.warn('Portal link fetch error:', e.message); }
      }

      return res.status(200).json({ success:true, reservationId:reservation.id, status:reservation.status, portalLink });
    }

    if (action === 'reserve') {
      if (req.method !== 'POST') throw new Error('POST required');
      let body = {};
      if (typeof req.body === 'string') body = JSON.parse(req.body);
      else body = req.body || {};

      const { listingId, checkIn, checkOut, guests, guestName, guestEmail, guestPhone } = body;
      if (!listingId||!checkIn||!checkOut||!guestName||!guestEmail) throw new Error('Missing required booking fields');

      const arrivalDate   = checkIn.split('T')[0].trim();
      const departureDate = checkOut.split('T')[0].trim();
      const nights        = Math.round((new Date(departureDate) - new Date(arrivalDate)) / (1000*60*60*24));
      const nameParts     = guestName.trim().split(' ');

      const data = await haFetch('/reservations', {
        method: 'POST',
        body: JSON.stringify({
          listingMapId:   parseInt(listingId),
          channelId:      2000,
          source:         'direct',
          arrivalDate,
          departureDate,
          numberOfGuests: parseInt(guests)||2,
          guestFirstName: nameParts[0]||'Guest',
          guestLastName:  nameParts.slice(1).join(' ')||'Guest',
          guestEmail:     guestEmail.trim(),
          guestPhone:     (guestPhone||'').trim(),
          nights,
          status:         'inquiry',
        }),
      });
      return res.status(200).json({success:true, reservation:data.result||data});
    }

    return res.status(400).json({success:false, error:`Unknown action: ${action}`});

  } catch(err) {
    console.error('HostAway error:', err.message);
    return res.status(200).json({success:false, error:err.message});
  }
};
