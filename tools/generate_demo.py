#!/usr/bin/env python3
"""Generate a seeded, synthetic CRM migration dataset for Matchpoint.

Produces:
  data/source.csv  - rows exported from the old CRM
  data/target.csv  - rows imported into the new CRM, after real-world drift
  data/truth.json  - the ground-truth pairing, used to score the matcher

Everything here is made up. Fixed seed, so the demo numbers are reproducible.
"""
import csv, json, random, pathlib

random.seed(20261210)
ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

FIRST = ["Aarav","Ishita","Rohan","Meera","Kabir","Ananya","Vikram","Sneha","Arjun","Priya",
         "Daniel","Sofia","Marcus","Elena","Tom","Nadia","Omar","Grace","Liam","Yuki",
         "Rahul","Divya","Karan","Neha","Sanjay","Pooja","Aditya","Riya","Nikhil","Tanvi"]
LAST = ["Sharma","Iyer","Patel","Nair","Reddy","Bose","Kulkarni","Mehta","Chopra","Rao",
        "Okafor","Silva","Novak","Haddad","Kim","Fischer","Moreau","Rossi","Larsen","Costa"]
COMPANY = ["Northwind Freight","Helios Analytics","Vantage Retail","Bluepeak Health","Kestrel Labs",
           "Meridian Foods","Ironwood Logistics","Lumen Fintech","Sunrise Pharma","Tessera Media",
           "Orbit Robotics","Cobalt Insurance","Riverbend Energy","Quarry Software","Pinecrest Travel"]
CITY = ["Bengaluru","Mumbai","Pune","Hyderabad","Chennai","Delhi","Austin","Berlin","Lisbon","Singapore"]
DOMAIN = ["gmail.com","outlook.com","yahoo.in","protonmail.com","company.co"]

def phone():
    n = f"9{random.randint(100000000, 999999999)}"
    return random.choice([f"+91 {n[:5]} {n[5:]}", f"{n[:5]}-{n[5:]}", f"({n[:5]}) {n[5:]}", f"0{n}"])

def name_variant(name):
    first, last = name.split(" ", 1)
    return random.choice([
        f"{first[0]}. {last}",
        f"{first} {last[0]}.",
        f"{first.lower()} {last}",
        f"{first} {last.upper()}",
        f"{first}  {last}",
        f"{first} {last[:-1]}",
        f"{last} {first}",
    ])

def email_change(email):
    local, _, _ = email.partition("@")
    return random.choice([f"{local}+crm@newmail.com", f"{local}@{random.choice(DOMAIN)}", f"{local}.old@{random.choice(DOMAIN)}"])

def fmt_phone(p):
    digits = "".join(c for c in p if c.isdigit())[-10:]
    return random.choice([f"{digits[:5]} {digits[5:]}", f"{digits[:5]}-{digits[5:]}", f"+91-{digits}", digits])

source, target, truth = [], [], []
next_id = 1000
sid = 0
def source_id():
    global sid
    sid += 1
    return f"S-{sid:04d}"
base = 380
for i in range(base):
    first, last = random.choice(FIRST), random.choice(LAST)
    name = f"{first} {last}"
    local = f"{first.lower()}.{last.lower()}{random.randint(1,99)}"
    row = {
        "id": source_id(),
        "name": name,
        "email": f"{local}@{random.choice(DOMAIN)}",
        "phone": phone(),
        "company": random.choice(COMPANY),
        "city": random.choice(CITY),
        "arr": random.choice([1200, 4800, 9600, 24000, 48000, 72000, 120000]),
    }
    source.append(dict(row))

    next_id += 1
    t = dict(row, id=f"HS-{next_id}")
    roll = random.random()
    if roll < 0.34:
        pass                                   # untouched
    elif roll < 0.48:
        field = random.choice(["company", "city", "arr"])
        t[field] = random.choice(COMPANY) if field == "company" else (random.choice(CITY) if field == "city" else int(t["arr"] * random.choice([0.8, 1.25])))
    elif roll < 0.60:
        t["name"] = name_variant(name)
    elif roll < 0.70:
        t["email"] = email_change(row["email"])
    elif roll < 0.76:
        t["phone"] = fmt_phone(row["phone"])
    elif roll < 0.84:
        t["name"] = name_variant(name)
        t["email"] = email_change(row["email"])
        t["city"] = random.choice(CITY)
    elif roll < 0.92:
        # hard case: the record was retyped by someone else on the way in, so the
        # only things still recognisable are the email local part and the city.
        t["name"] = name_variant(name)
        t["email"] = f"{row['email'].split('@')[0]}@{random.choice(DOMAIN)}"
        t["phone"] = fmt_phone(f"9{random.randint(100000000, 999999999)}")
        t["company"] = random.choice(COMPANY)
        t["arr"] = int(t["arr"] * random.choice([0.9, 1.1]))
    elif roll < 0.955:
        # worst case: nothing survives except a shared city. The tool should refuse
        # to guess and leave both records unmatched.
        t["name"] = f"{random.choice(FIRST)} {random.choice(LAST)}"
        t["email"] = f"{random.choice(FIRST).lower()}.{random.randint(1000,9999)}@{random.choice(DOMAIN)}"
        t["phone"] = fmt_phone(f"9{random.randint(100000000, 999999999)}")
        t["company"] = random.choice(COMPANY)
    else:
        # same person entered twice in the old CRM; the new CRM has one record
        dup = dict(row, id=source_id(), email=email_change(row["email"]))
        source.append(dup)
        truth.append({"source_id": dup["id"], "target_id": t["id"], "kind": "duplicate"})
    target.append(t)
    truth.append({"source_id": row["id"], "target_id": t["id"], "kind": "match"})

# lookalikes: two different humans, one letter apart, at the same company.
# A matcher that only scores similarity will confuse these, so they are the trap the review queue exists for.
for i in range(12):
    first, last = random.choice(FIRST), random.choice(LAST)
    company, city = random.choice(COMPANY), random.choice(CITY)
    a = {"id": source_id(), "name": f"{first} {last}",
         "email": f"{first.lower()}.{last.lower()}@workmail.com", "phone": phone(),
         "company": company, "city": city, "arr": 48000}
    source.append(a)
    next_id += 1
    b = {"id": f"HS-{next_id}", "name": f"{first} {last[:-1] if len(last) > 4 else last + 'a'}",
         "email": f"{first.lower()}.{last.lower()}2@workmail.com", "phone": phone(),
         "company": company, "city": city, "arr": 48000}
    target.append(b)

# people who never made it across, and people who exist only in the new CRM
for i in range(28):
    first, last = random.choice(FIRST), random.choice(LAST)
    source.append({"id": source_id(), "name": f"{first} {last}",
                   "email": f"{first.lower()}.{last.lower()}{random.randint(100,999)}@{random.choice(DOMAIN)}",
                   "phone": phone(), "company": random.choice(COMPANY),
                   "city": random.choice(CITY), "arr": random.choice([4800, 24000, 48000])})
for i in range(26):
    first, last = random.choice(FIRST), random.choice(LAST)
    next_id += 1
    target.append({"id": f"HS-{next_id}", "name": f"{first} {last}",
                   "email": f"{first.lower()}{last.lower()}@{random.choice(DOMAIN)}",
                   "phone": phone(), "company": random.choice(COMPANY),
                   "city": random.choice(CITY), "arr": random.choice([4800, 9600, 72000])})

random.shuffle(source)
random.shuffle(target)
FIELDS = ["id", "name", "email", "phone", "company", "city", "arr"]
for path, rows in ((DATA / "source.csv", source), (DATA / "target.csv", target)):
    with open(path, "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)
(DATA / "truth.json").write_text(json.dumps(truth, indent=1))
print(f"source={len(source)} target={len(target)} truth={len(truth)}")
