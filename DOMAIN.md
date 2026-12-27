Gororobas is a social & knowledge network related to Agroecology, Agroforestry & Permaculture. It's part collaborative wiki, part post-based social network, part personal field journal.

It has 4 core pieces:
- **Profiles:** people who can share  publications and contribute to the wiki. Profiles build their networks of **social circles**.
- **Wiki:** a network of entities of specific kinds (plants, animals, tools, etc.) which are defined by a collection of ClaimRecords and ExternalSourceRecords.
    - **Claims** are made by profiles in the platform
    - **External sources** are fetched via APIs, such as GBIF and Wikidata
    - Records are fed into customizable **lenses** that yield contextual perspectives of that entity, which each person interprets as they see fit. A lens could produce an article, map, timeline, statistical distribution, cultivation calendar, interactive graph, collection of conflicting accounts, or something entirely unexpected.
- **Publications:** rich text + media entries ranging from a single-line tweet-like thought to a long essay. Publications can be restricted to specific social circles.
- **Personal journal:** end-to-end encrypted field notes each person holds. It includes rich text and media.

A central theme to Gororobas is **contextualization**:
- of people's networks of trust via social circles
- of knowledge via lenses and open claims that build ample perspectives
- of a quick-to-write journal that allows people to reflect and learn daily

Most choices are made under this guiding principle. When you see an opportunity to make a feature less centralized or canonical, in favor of more contextualized and decentralized, let us know.

## Profiles and social circles
Gororobas treats delicate political themes that demand high levels of trust and privacy.

Initially, our design had the idea of vetted members - while a newcomer wasn't approved by a moderator, they wouldn't be able to see community-only content and would have limited reach for their content. This put obvious pressures on moderation and wouldn't necessarily prevent abuse.

In the spirit of contextualization, we opted for introducing **social circles**: each person determines their webs of trust and can choose to share their publications with any number of these (or with the entire network). This also works for the browsing side: they can access each social circle's feeds. This gives people the ability to better choose who they trust and who they interact with, more closely matching real-life webs of trust and relationships.

Social circles are live - if I invite Jasmin to my "Real-life friends" circle, they'll be able to see my publication from 4 years ago.

Profiles can DM each-other. DMs are e2e encrypted via Jazz V2, the database we'll be using. We'll allow people to store their encryption recovery key with us, although we won't recommend that and will push for password managers. In DMs with people who have their keys stored with us, we'll show a short prompt saying that is the case so that both sides know not to trust encryption too much.

Profiles can optionally include a timeline of **locations** the person has lived in. Each location is a mix of a municipality and an altitude, which we can run through a climate API to get a climate profile for each location. This is later used in the wiki to provide more useful information to each context.

❓ **Open question:** should we encrypt publications by social circle to provide maximum privacy at the cost of not being able to process publications with LLMs and properly search them, or do we trust access control to enforce it?
    My current thinking is that if we could bring LLM processing into people's devices, then we could make everything encrypted and carry the social circle of the originating publication into the generated claims.

❓ **Open question:** how to prevent abuse now that we're moving away from moderation? 
    Biggest worry is LLM spam and people accidentally sharing what they don't want to share.

## Publications
Rich text posts shared with everyone or specific social circles. They don't have a character limit and render dynamically based on their size and presence of media.

Publications can be commented on, with a lightweight parent/child threading ability for replies and contextual conversations. Comments can be reacted to for quick non-textual replies (inspired by Slack).

Comments' visibility and access control are inherited by their parent publication id. Everyone in the publication's social circle will be able to see them. People can always "Reply in a DM" in case they want to have a private conversation with the author.

## Rich text
Publications, journal notes and comments are all written in structured rich text.

Its components:
- **Content Toolbar**
    - Formatting: bold, italics
    - Inline nodes: links and entity references
    - Block nodes: media selection
    - Block type selection: Title (h1), Subtitle (h2), Topic (h3), Quote (blockquote), Ordered list, Unordered list
- **Metadata Toolbar**
    - Posts' publishedAt date; Events' start and end partial dates
    - Language
    - Visibility to social circles

## Journal
Encrypted and personal to the owner, the journal is where most of the writing/logging happens. It's modeled after the idea of the Content Triangle by David Perell and Tiago Forte's Building a Second Brain methodology.

People start their learning from conversations and experience, capture unstructured notes in the journal, and turn sticky ideas into publications. Their journal is a single chronological timeline that includes all their notes, publications, comments and wiki contributions.

A good chunk of ideas in the journal will be captured through voice memos. We run transcription models on-device to make them searchable and scannable.

We are researching ways to make the journal auto-organizing like [MyMind](https://mymind.com/), but with on-device intelligence that doesn't break encryption.

## Wiki
The wiki takes the wikipedia/wikidata concept of a knowledge commons and flip it on its head: instead of canonical answers vetted through a collaborative (and sometimes adversarial) editing process of a single live article, an **entity** in Gororobas' wiki is made of up a soup of claims and external data, which then gets summarized via user-chosen lenses.

There are multiple **entity kinds** - animals, plants, tools, concepts, noteworthy people, etc.

**Claims** are specific pieces of information produced either manually or by extracting from publications via ML. The claim's **provenance** is either **authored** or **inferred.**

When designing new claims, 4 questions guide whether it should exist and how:

1. Is it present in people's day-to-day? If so, frame them as "people-first": external sources bring in the encyclopedic information, people in Gororobas bring the way they perceive, remember and talk about things.
    - For example, we want to allow people to share the mature height of plants in their context, but we can't expect regular people to precisely measure their +10m mangoes. After a certain threshold, we're terrible with numeric measurements, so instead the `PlantMatureHeightClaim` is made of height ranges. However, Syntropedia and other external sources contain precise measurements. The lenses (explained below) can use these different data shapes to build a cohesive view into a plant's height to supply the example decisions below.
2. Does the answer change meaningfully based on context? If not and we have a reliable external source, pull from that as a canonical answer (i.e. for scientific classification)
3. What decisions would different readers make regarding the proposed claim's subject? Going back to the height example, decisions include: 
    - is plant A of medium strata lower than plant B?
    - do I need special equipment/knowledge to manage this plant?
    - how much shade can this tree project over our area?
4. What data could better answer the decisions above?
    - For example, we used to have a OptimalGrowthTemperatureClaim for plants. Turns out this is confusing, and given RaisingExperienceClaim already carries the person's location & climate profile, we can get a much better answer from that.

Claims can also be restricted to specific social circles. Inferred claims inherit the social circles of their related publications. Claims can be deleted and edited, they're not immutable events. The database we'll use, Jazz, includes rich row history to introspect how a claim has changed.

When a publication gets deleted, all of its inferred claims are deleted with it. When a person confirms or edits an inferred claim, it becomes authored and won't be deleted when the publication gets deleted. When they dismiss an inferred claim, re-inferencing doesn't resurrect that claim. Inferencing is idempotent and won't duplicate claims.

We have 10s of claim types, each with its own schema. Some of them are external identifiers, such as the WikidataIdClaim. From these identifiers, we query **external data sources** on a schedule to enrich the entity with data vetted by other communities. Each sourced run produces an **external observation** for that entity. Unlike claims, observations are append-only events, so we have a history of how they changed. External observations are keyed by their `(provider, externalId)`, not by their claim IDs or related wiki entities. The same observation can be used by multiple claims, and an entity can have multiple external id claims to the same provider. Lenses (see below) are what decide what external data to render in each entity's page.

Each claim type defines how it relates to entities - most are single-entity, like the NameClaim, but some apply to multiple, such as CultivarOfClaim which relates a cultivar entity to a parent plant.

Each claim type has its own way of registering the **information source**. For example, a name can come from:
- a personal experience - "this is how I grew up saying it"
- a reference - "I read it in book or article X"
- teaching from someone or some community - "the people X or the person Y told me this is how they call it"

People may create entities that already exist (i.e. Roberto creates "Aipim" when "Mandioca" article already exists). We'll try to prevent this with clever & clear UX in the entity creation form/flow. When that doesn't work, people will be able to submit a SameAsClaim that points out that 2+ entities may be the same. We still don't have a plan for the actual merging of entities, we need more usage to get a decision on this.

From the soup of claims and external observations, **lenses** build different **perspectives** on the data. As an example, an agroforestry lens will put more emphasis on a plant's strata and pruning response, while a cooking lens will highlight its geographical origins and edible parts. Perspectives produce not only the data, but also the UI to be rendered for the article. Lenses can build on the person's locations and social circles to, say, give higher preference to claims by people they know, or to those from similar climate.

Example lenses on plants/cultivars that cater to specific audiences:

- Agroforestry practitioner
- Cooks
- Seed guardians: seed properties, experiences by weather/climate, who has successfully raised, etc.
- Botanists: detailed scientific classification, botanic properties like propagation & leaf persistence
- Healers / Raizeiras: uses by humans, geographical origins
- Curious browser: 3-5 assorted facts & curiosities, sorted randomly at every load with a "re-roll" button

---

## Features under consideration
- Organization profiles
    ❓ **Open question:** what's the cost of starting without organizations for now?
    ❓ **Open question:** should organizations have DMs?
        LinkedIn:
            - orgs. can't initiate DMs, only receive
            - orgs. define their message topics and members choose which they're starting
            - admins have visibility into who sent what message inside the org, and members have a dedicated org. inbox
            - orgs can control whether people can message them at all
    ❓ **Open question:** should we perhaps name them "pages" instead of "organizations" to be more generic? Apparently that's how LinkedIn does it?
    
- Event publications, building upon posts with added start/end & location metadata. Event's dates would use [OpenEvnt's PartialDate spec](https://evnt.directory/spec/open-evnt-partialdate).
