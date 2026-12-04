--
-- PostgreSQL database dump
--

-- Dumped from database version 16.3
-- Dumped by pg_dump version 16.3

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: aud_worklist_study; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.aud_worklist_study (
    audit_id bigint NOT NULL,
    worklist_study_id bigint NOT NULL,
    worklist_id bigint NOT NULL,
    study_id bigint NOT NULL,
    is_deleted integer DEFAULT 0 NOT NULL,
    change_reason_detail text,
    date_created timestamp without time zone,
    created_by character varying(100),
    date_modified timestamp without time zone,
    modified_by character varying(100),
    subdomain character varying(30),
    changed_by character varying(100) NOT NULL,
    date_changed timestamp without time zone DEFAULT CURRENT_TIMESTAMP(0) NOT NULL,
    change_reason character varying(3) NOT NULL
);


ALTER TABLE public.aud_worklist_study OWNER TO postgres;

--
-- Name: TABLE aud_worklist_study; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON TABLE public.aud_worklist_study IS 'This table will tracks changes to worklist_study table';


--
-- Name: aud_worklist_study_audit_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.aud_worklist_study_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.aud_worklist_study_audit_id_seq OWNER TO postgres;

--
-- Name: aud_worklist_study_audit_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.aud_worklist_study_audit_id_seq OWNED BY public.aud_worklist_study.audit_id;


--
-- Name: worklist_study; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.worklist_study (
    worklist_study_id bigint NOT NULL,
    worklist_id bigint NOT NULL,
    study_id bigint NOT NULL,
    is_deleted integer DEFAULT 0 NOT NULL,
    change_reason_detail text,
    date_created timestamp without time zone DEFAULT CURRENT_TIMESTAMP(0) NOT NULL,
    created_by character varying(100) NOT NULL,
    date_modified timestamp without time zone,
    modified_by character varying(100),
    subdomain character varying(30)
);


ALTER TABLE public.worklist_study OWNER TO postgres;

--
-- Name: TABLE worklist_study; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON TABLE public.worklist_study IS 'Studies a SELECTED-scope worklist is limited to; each must be assigned to the workflow of the worklist';


--
-- Name: COLUMN worklist_study.worklist_study_id; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.worklist_study.worklist_study_id IS 'Primary Key';


--
-- Name: worklist_study_worklist_study_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.worklist_study_worklist_study_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.worklist_study_worklist_study_id_seq OWNER TO postgres;

--
-- Name: worklist_study_worklist_study_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.worklist_study_worklist_study_id_seq OWNED BY public.worklist_study.worklist_study_id;


--
-- Name: aud_worklist_study audit_id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.aud_worklist_study ALTER COLUMN audit_id SET DEFAULT nextval('public.aud_worklist_study_audit_id_seq'::regclass);


--
-- Name: worklist_study worklist_study_id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.worklist_study ALTER COLUMN worklist_study_id SET DEFAULT nextval('public.worklist_study_worklist_study_id_seq'::regclass);


--
-- Data for Name: aud_worklist_study; Type: TABLE DATA; Schema: public; Owner: postgres
--

COPY public.aud_worklist_study (audit_id, worklist_study_id, worklist_id, study_id, is_deleted, change_reason_detail, date_created, created_by, date_modified, modified_by, subdomain, changed_by, date_changed, change_reason) FROM stdin;
\.


--
-- Data for Name: worklist_study; Type: TABLE DATA; Schema: public; Owner: postgres
--

COPY public.worklist_study (worklist_study_id, worklist_id, study_id, is_deleted, change_reason_detail, date_created, created_by, date_modified, modified_by, subdomain) FROM stdin;
3	27	11	3	integration test	2026-11-05 09:50:12	admin@indx.ai	2026-11-05 09:50:12	admin@indx.ai	\N
1	26	5	1	integration test	2026-11-05 09:50:12	admin@indx.ai	2026-11-05 09:50:12	admin@indx.ai	\N
2	26	9	2	integration test	2026-11-05 09:50:12	admin@indx.ai	2026-11-05 09:50:12	admin@indx.ai	\N
6	29	11	6	integration test	2026-11-05 09:50:22	admin@indx.ai	2026-11-05 09:50:22	admin@indx.ai	\N
4	28	5	4	integration test	2026-11-05 09:50:22	admin@indx.ai	2026-11-05 09:50:23	admin@indx.ai	\N
5	28	9	5	integration test	2026-11-05 09:50:22	admin@indx.ai	2026-11-05 09:50:23	admin@indx.ai	\N
\.


--
-- Name: aud_worklist_study_audit_id_seq; Type: SEQUENCE SET; Schema: public; Owner: postgres
--

SELECT pg_catalog.setval('public.aud_worklist_study_audit_id_seq', 1, false);


--
-- Name: worklist_study_worklist_study_id_seq; Type: SEQUENCE SET; Schema: public; Owner: postgres
--

SELECT pg_catalog.setval('public.worklist_study_worklist_study_id_seq', 6, true);


--
-- Name: aud_worklist_study pk_aud_worklist_study_id; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.aud_worklist_study
    ADD CONSTRAINT pk_aud_worklist_study_id PRIMARY KEY (audit_id);


--
-- Name: worklist_study pk_worklist_study_id; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.worklist_study
    ADD CONSTRAINT pk_worklist_study_id PRIMARY KEY (worklist_study_id);


--
-- Name: worklist_study uk_wklst_study; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.worklist_study
    ADD CONSTRAINT uk_wklst_study UNIQUE (worklist_id, study_id, is_deleted);


--
-- Name: idx_wklst_is_deleted; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_wklst_is_deleted ON public.worklist_study USING btree (is_deleted);


--
-- Name: idx_wklst_study_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_wklst_study_id ON public.worklist_study USING btree (study_id);


--
-- Name: idx_wklst_worklist_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_wklst_worklist_id ON public.worklist_study USING btree (worklist_id);


--
-- Name: worklist_study taiu_worklist_study; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER taiu_worklist_study AFTER INSERT OR UPDATE ON public.worklist_study FOR EACH ROW EXECUTE FUNCTION public.fct_taiu_worklist_study();


--
-- Name: worklist_study tbd_worklist_study; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER tbd_worklist_study BEFORE DELETE ON public.worklist_study FOR EACH ROW EXECUTE FUNCTION public.fct_tbd_worklist_study();


--
-- Name: worklist_study tbi_worklist_study; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER tbi_worklist_study BEFORE INSERT ON public.worklist_study FOR EACH ROW EXECUTE FUNCTION public.fct_tbi_worklist_study();


--
-- Name: worklist_study tbu_worklist_study; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER tbu_worklist_study BEFORE UPDATE ON public.worklist_study FOR EACH ROW EXECUTE FUNCTION public.fct_tbu_worklist_study();


--
-- Name: worklist_study fk_wklst_study_id; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.worklist_study
    ADD CONSTRAINT fk_wklst_study_id FOREIGN KEY (study_id) REFERENCES public.study(study_id) ON UPDATE RESTRICT ON DELETE RESTRICT;


--
-- Name: worklist_study fk_wklst_worklist_id; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.worklist_study
    ADD CONSTRAINT fk_wklst_worklist_id FOREIGN KEY (worklist_id) REFERENCES public.worklist(worklist_id) ON UPDATE RESTRICT ON DELETE RESTRICT;


--
-- PostgreSQL database dump complete
--

