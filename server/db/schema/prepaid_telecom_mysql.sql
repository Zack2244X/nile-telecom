-- =============================================================================
-- Prepaid telecom database. MySQL 8.0, InnoDB, utf8mb4.
-- 18 tables, 23 foreign keys, derived from the approved ERD model (T-numbers kept).
-- Includes full sample data and display queries in one runnable script.
-- =============================================================================

CREATE DATABASE IF NOT EXISTS prepaid_telecom
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_0900_ai_ci;

USE prepaid_telecom;

SET NAMES utf8mb4 COLLATE utf8mb4_0900_ai_ci;

DROP TABLE IF EXISTS
    TICKET_UPDATES, SUPPORT_TICKETS, USAGE_CHARGES, USAGE_RECORDS, SUBSCRIPTIONS,
    TRANSACTIONS, PLAN_ALLOWANCES, PLANS, SERVICE_TYPES, SIM_ASSIGNMENTS,
    NUMBER_ASSIGNMENTS, SIM_CARDS, PHONE_NUMBERS, MOBILE_LINES, EMPLOYEES,
    BRANCHES, CUSTOMER_CONTACT_NUMBERS, CUSTOMERS;

-- -----------------------------------------------------------------------------
-- Customers and contact data
-- -----------------------------------------------------------------------------

CREATE TABLE CUSTOMERS (
    Customer_ID       INT           NOT NULL AUTO_INCREMENT,
    National_ID       VARCHAR(20)   NOT NULL,
    Full_Name         VARCHAR(120)  NOT NULL,
    Date_Of_Birth     DATE          NOT NULL,
    Email             VARCHAR(255)  NULL,
    Street            VARCHAR(120)  NULL,
    City              VARCHAR(60)   NOT NULL,
    Governorate       VARCHAR(60)   NOT NULL,
    Customer_Status   VARCHAR(20)   NOT NULL,
    Registration_Date DATE          NOT NULL,
    PRIMARY KEY (Customer_ID),
    UNIQUE KEY uq_customers_national_id (National_ID),
    CONSTRAINT ck_customers_status
        CHECK (Customer_Status IN ('Active', 'Suspended', 'Closed'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='ERD entity Customer (T1)';

CREATE TABLE CUSTOMER_CONTACT_NUMBERS (
    Customer_ID     INT          NOT NULL,
    Contact_Number  VARCHAR(20)  NOT NULL,
    PRIMARY KEY (Customer_ID, Contact_Number),
    CONSTRAINT fk_contact_customer
        FOREIGN KEY (Customer_ID) REFERENCES CUSTOMERS (Customer_ID)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Multivalued Contact_Number of Customer (T2)';

-- -----------------------------------------------------------------------------
-- Branches and staff
-- -----------------------------------------------------------------------------

CREATE TABLE BRANCHES (
    Branch_ID    INT           NOT NULL AUTO_INCREMENT,
    Branch_Name  VARCHAR(100)  NOT NULL,
    City         VARCHAR(60)   NOT NULL,
    Address_Line VARCHAR(150)  NOT NULL,
    Phone_Number VARCHAR(20)   NOT NULL,
    PRIMARY KEY (Branch_ID)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='ERD entity Branch (T3)';

CREATE TABLE EMPLOYEES (
    Employee_ID     INT          NOT NULL AUTO_INCREMENT,
    Branch_ID       INT          NOT NULL,
    Full_Name       VARCHAR(120) NOT NULL,
    Phone_Number    VARCHAR(20)  NULL,
    Job_Role        VARCHAR(40)  NOT NULL,
    Hire_Date       DATE         NOT NULL,
    Employee_Status VARCHAR(20)  NOT NULL,
    PRIMARY KEY (Employee_ID),
    CONSTRAINT fk_employees_branch
        FOREIGN KEY (Branch_ID) REFERENCES BRANCHES (Branch_ID),
    CONSTRAINT ck_employees_status
        CHECK (Employee_Status IN ('Active', 'On_Leave', 'Terminated'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='ERD entity Employee (T4)';

-- -----------------------------------------------------------------------------
-- Lines, numbers and SIMs
-- -----------------------------------------------------------------------------

CREATE TABLE MOBILE_LINES (
    Line_ID           INT         NOT NULL AUTO_INCREMENT,
    Customer_ID       INT         NOT NULL,
    Line_Status       VARCHAR(20) NOT NULL,
    Activation_Date   DATE        NULL,
    Deactivation_Date DATE        NULL,
    PRIMARY KEY (Line_ID),
    CONSTRAINT fk_lines_customer
        FOREIGN KEY (Customer_ID) REFERENCES CUSTOMERS (Customer_ID),
    CONSTRAINT ck_lines_status
        CHECK (Line_Status IN ('Active', 'Suspended', 'Deactivated')),
    CONSTRAINT ck_lines_dates
        CHECK (Deactivation_Date IS NULL OR Activation_Date IS NULL
               OR Deactivation_Date >= Activation_Date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='ERD entity Mobile_Line (T5)';

CREATE TABLE PHONE_NUMBERS (
    Number_ID     INT         NOT NULL AUTO_INCREMENT,
    Phone_Number  VARCHAR(20) NOT NULL,
    Number_Status VARCHAR(20) NOT NULL,
    PRIMARY KEY (Number_ID),
    UNIQUE KEY uq_numbers_phone_number (Phone_Number),
    CONSTRAINT ck_numbers_status
        CHECK (Number_Status IN ('Available', 'Reserved', 'Assigned', 'Retired'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='ERD entity Phone_Number (T6)';

CREATE TABLE SIM_CARDS (
    SIM_ID          INT         NOT NULL AUTO_INCREMENT,
    ICCID           VARCHAR(22) NOT NULL,
    SIM_Type        VARCHAR(10) NOT NULL,
    SIM_Status      VARCHAR(20) NOT NULL,
    Activation_Date DATE        NULL,
    PRIMARY KEY (SIM_ID),
    UNIQUE KEY uq_sims_iccid (ICCID),
    CONSTRAINT ck_sims_type CHECK (SIM_Type IN ('Physical', 'eSIM')),
    CONSTRAINT ck_sims_status
        CHECK (SIM_Status IN ('Available', 'Active', 'Suspended', 'Retired'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='ERD entity SIM_Card (T7)';

CREATE TABLE NUMBER_ASSIGNMENTS (
    Assignment_ID INT  NOT NULL AUTO_INCREMENT,
    Line_ID       INT  NOT NULL,
    Number_ID     INT  NOT NULL,
    Start_Date    DATE NOT NULL,
    End_Date      DATE NULL,
    PRIMARY KEY (Assignment_ID),
    CONSTRAINT fk_num_assign_line
        FOREIGN KEY (Line_ID) REFERENCES MOBILE_LINES (Line_ID),
    CONSTRAINT fk_num_assign_number
        FOREIGN KEY (Number_ID) REFERENCES PHONE_NUMBERS (Number_ID),
    CONSTRAINT ck_num_assign_dates
        CHECK (End_Date IS NULL OR End_Date >= Start_Date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Number to line assignment history (T8)';

CREATE TABLE SIM_ASSIGNMENTS (
    Assignment_ID INT  NOT NULL AUTO_INCREMENT,
    Line_ID       INT  NOT NULL,
    SIM_ID        INT  NOT NULL,
    Start_Date    DATE NOT NULL,
    End_Date      DATE NULL,
    PRIMARY KEY (Assignment_ID),
    CONSTRAINT fk_sim_assign_line
        FOREIGN KEY (Line_ID) REFERENCES MOBILE_LINES (Line_ID),
    CONSTRAINT fk_sim_assign_sim
        FOREIGN KEY (SIM_ID) REFERENCES SIM_CARDS (SIM_ID),
    CONSTRAINT ck_sim_assign_dates
        CHECK (End_Date IS NULL OR End_Date >= Start_Date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='SIM to line assignment history (T9)';

-- -----------------------------------------------------------------------------
-- Services, plans and allowances
-- -----------------------------------------------------------------------------

CREATE TABLE SERVICE_TYPES (
    Service_Type_ID    INT           NOT NULL AUTO_INCREMENT,
    Service_Name       VARCHAR(40)   NOT NULL,
    Unit_Label         VARCHAR(20)   NOT NULL,
    Default_Unit_Price DECIMAL(10,4) NOT NULL,
    Is_Active          BOOLEAN       NOT NULL,
    PRIMARY KEY (Service_Type_ID),
    UNIQUE KEY uq_services_name (Service_Name),
    CONSTRAINT ck_services_price CHECK (Default_Unit_Price >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='ERD entity Service_Type (T10)';

CREATE TABLE PLANS (
    Plan_ID       INT           NOT NULL AUTO_INCREMENT,
    Plan_Code     VARCHAR(40)   NOT NULL,
    Plan_Name     VARCHAR(80)   NOT NULL,
    Plan_Category VARCHAR(10)   NOT NULL DEFAULT 'Basic',
    Plan_Coverage VARCHAR(15)   NOT NULL DEFAULT 'Domestic',
    Plan_Type     VARCHAR(30)   NOT NULL,
    Plan_Price    DECIMAL(10,2) NOT NULL,
    Validity_Days INT           NOT NULL,
    Is_Active     BOOLEAN       NOT NULL,
    PRIMARY KEY (Plan_ID),
    CONSTRAINT uq_plans_code UNIQUE (Plan_Code),
    CONSTRAINT ck_plans_category CHECK (Plan_Category IN ('Basic', 'AddOn')),
    CONSTRAINT ck_plans_coverage CHECK (Plan_Coverage IN ('Domestic', 'International')),
    CONSTRAINT ck_plans_price CHECK (Plan_Price >= 0),
    CONSTRAINT ck_plans_validity CHECK (Validity_Days > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='ERD entity Plan (T11)';

CREATE TABLE PLAN_ALLOWANCES (
    Plan_ID          INT           NOT NULL,
    Service_Type_ID  INT           NOT NULL,
    Included_Units   DECIMAL(12,2) NOT NULL,
    Extra_Unit_Price DECIMAL(10,4) NOT NULL,
    PRIMARY KEY (Plan_ID, Service_Type_ID),
    CONSTRAINT fk_allowances_plan
        FOREIGN KEY (Plan_ID) REFERENCES PLANS (Plan_ID),
    CONSTRAINT fk_allowances_service
        FOREIGN KEY (Service_Type_ID) REFERENCES SERVICE_TYPES (Service_Type_ID),
    CONSTRAINT ck_allowances_units CHECK (Included_Units >= 0),
    CONSTRAINT ck_allowances_price CHECK (Extra_Unit_Price >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Plan allowance, Plan to Service_Type (T12)';

-- -----------------------------------------------------------------------------
-- Money, subscriptions and usage
-- -----------------------------------------------------------------------------

CREATE TABLE TRANSACTIONS (
    Transaction_ID       BIGINT        NOT NULL AUTO_INCREMENT,
    Line_ID              INT           NOT NULL,
    Transaction_Type     VARCHAR(20)   NOT NULL,
    Amount               DECIMAL(10,2) NOT NULL,
    Transaction_Datetime DATETIME      NOT NULL,
    Payment_Method       VARCHAR(30)   NULL,
    Transaction_Status   VARCHAR(20)   NOT NULL,
    Recharge_Serial      VARCHAR(40)   NULL,
    PRIMARY KEY (Transaction_ID),
    UNIQUE KEY uq_txn_recharge_serial (Recharge_Serial),
    CONSTRAINT fk_txn_line
        FOREIGN KEY (Line_ID) REFERENCES MOBILE_LINES (Line_ID),
    CONSTRAINT ck_txn_type
        CHECK (Transaction_Type IN ('Recharge', 'Plan_Purchase', 'Usage_Debit')),
    CONSTRAINT ck_txn_status
        CHECK (Transaction_Status IN ('Completed', 'Pending', 'Failed', 'Reversed')),
    CONSTRAINT ck_txn_amount CHECK (Amount >= 0),
    CONSTRAINT ck_txn_payment_method
        CHECK (Payment_Method IS NULL
               OR Payment_Method IN ('Cash', 'Card', 'Voucher', 'Wallet', 'Bank_Transfer')),
    CONSTRAINT ck_txn_recharge_serial
        CHECK (Transaction_Type <> 'Recharge' OR Recharge_Serial IS NOT NULL),
    CONSTRAINT ck_txn_usage_debit
        CHECK (Transaction_Type <> 'Usage_Debit'
               OR (Recharge_Serial IS NULL AND Payment_Method IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='ERD entity Transaction (T15)';

CREATE TABLE SUBSCRIPTIONS (
    Subscription_ID         INT         NOT NULL AUTO_INCREMENT,
    Line_ID                 INT         NOT NULL,
    Plan_ID                 INT         NOT NULL,
    Purchase_Transaction_ID BIGINT      NOT NULL,
    Start_Date              DATE        NOT NULL,
    End_Date                DATE        NOT NULL,
    Subscription_Status     VARCHAR(20) NOT NULL,
    PRIMARY KEY (Subscription_ID),
    UNIQUE KEY uq_subs_purchase_txn (Purchase_Transaction_ID),
    CONSTRAINT fk_subs_line
        FOREIGN KEY (Line_ID) REFERENCES MOBILE_LINES (Line_ID),
    CONSTRAINT fk_subs_plan
        FOREIGN KEY (Plan_ID) REFERENCES PLANS (Plan_ID),
    CONSTRAINT fk_subs_purchase_txn
        FOREIGN KEY (Purchase_Transaction_ID) REFERENCES TRANSACTIONS (Transaction_ID),
    CONSTRAINT ck_subs_status
        CHECK (Subscription_Status IN ('Active', 'Expired', 'Cancelled')),
    CONSTRAINT ck_subs_dates CHECK (End_Date >= Start_Date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='ERD entity Subscription (T13)';

CREATE TABLE USAGE_RECORDS (
    Usage_ID        BIGINT        NOT NULL AUTO_INCREMENT,
    Line_ID         INT           NOT NULL,
    Service_Type_ID INT           NOT NULL,
    Subscription_ID INT           NULL,
    Usage_Event_Ref VARCHAR(64)   NOT NULL,
    Usage_Datetime  DATETIME      NOT NULL,
    Consumed_Units  DECIMAL(12,2) NOT NULL,
    Network_Type    VARCHAR(20)   NULL,
    PRIMARY KEY (Usage_ID),
    CONSTRAINT fk_usage_line
        FOREIGN KEY (Line_ID) REFERENCES MOBILE_LINES (Line_ID),
    CONSTRAINT fk_usage_service
        FOREIGN KEY (Service_Type_ID) REFERENCES SERVICE_TYPES (Service_Type_ID),
    CONSTRAINT fk_usage_subscription
        FOREIGN KEY (Subscription_ID) REFERENCES SUBSCRIPTIONS (Subscription_ID),
    CONSTRAINT ck_usage_units CHECK (Consumed_Units > 0),
    CONSTRAINT ck_usage_network
        CHECK (Network_Type IS NULL OR Network_Type IN ('2G', '3G', '4G', '5G'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='ERD entity Usage_Record (T14)';

CREATE TABLE USAGE_CHARGES (
    Usage_ID       BIGINT NOT NULL,
    Transaction_ID BIGINT NOT NULL,
    PRIMARY KEY (Usage_ID, Transaction_ID),
    CONSTRAINT fk_charges_usage
        FOREIGN KEY (Usage_ID) REFERENCES USAGE_RECORDS (Usage_ID),
    CONSTRAINT fk_charges_txn
        FOREIGN KEY (Transaction_ID) REFERENCES TRANSACTIONS (Transaction_ID)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Charges relationship, usage to debit (T16)';

-- -----------------------------------------------------------------------------
-- Support
-- -----------------------------------------------------------------------------

CREATE TABLE SUPPORT_TICKETS (
    Ticket_ID        INT          NOT NULL AUTO_INCREMENT,
    Customer_ID      INT          NOT NULL,
    Line_ID          INT          NULL,
    Employee_ID      INT          NULL,
    Category         VARCHAR(40)  NOT NULL,
    Priority         VARCHAR(10)  NOT NULL,
    Ticket_Status    VARCHAR(20)  NOT NULL,
    Subject          VARCHAR(150) NOT NULL,
    Description      TEXT         NOT NULL,
    Created_Datetime DATETIME     NOT NULL,
    Closed_Datetime  DATETIME     NULL,
    PRIMARY KEY (Ticket_ID),
    CONSTRAINT fk_tickets_customer
        FOREIGN KEY (Customer_ID) REFERENCES CUSTOMERS (Customer_ID),
    CONSTRAINT fk_tickets_line
        FOREIGN KEY (Line_ID) REFERENCES MOBILE_LINES (Line_ID),
    CONSTRAINT fk_tickets_employee
        FOREIGN KEY (Employee_ID) REFERENCES EMPLOYEES (Employee_ID),
    CONSTRAINT ck_tickets_priority
        CHECK (Priority IN ('Low', 'Medium', 'High', 'Urgent')),
    CONSTRAINT ck_tickets_status
        CHECK (Ticket_Status IN ('Open', 'In_Progress', 'Resolved', 'Closed')),
    CONSTRAINT ck_tickets_dates
        CHECK (Closed_Datetime IS NULL OR Closed_Datetime >= Created_Datetime)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='ERD entity Support_Ticket (T17)';

CREATE TABLE TICKET_UPDATES (
    Ticket_ID       INT         NOT NULL,
    Update_No       INT         NOT NULL,
    Employee_ID     INT         NOT NULL,
    Update_Datetime DATETIME    NOT NULL,
    Old_Status      VARCHAR(20) NULL,
    New_Status      VARCHAR(20) NOT NULL,
    Description     TEXT        NOT NULL,
    PRIMARY KEY (Ticket_ID, Update_No),
    CONSTRAINT fk_updates_ticket
        FOREIGN KEY (Ticket_ID) REFERENCES SUPPORT_TICKETS (Ticket_ID),
    CONSTRAINT fk_updates_employee
        FOREIGN KEY (Employee_ID) REFERENCES EMPLOYEES (Employee_ID),
    CONSTRAINT ck_updates_no CHECK (Update_No > 0),
    CONSTRAINT ck_updates_old_status
        CHECK (Old_Status IS NULL
               OR Old_Status IN ('Open', 'In_Progress', 'Resolved', 'Closed')),
    CONSTRAINT ck_updates_new_status
        CHECK (New_Status IN ('Open', 'In_Progress', 'Resolved', 'Closed'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='ERD entity Ticket_Update (T18), weak entity';

-- =============================================================================
-- SAMPLE DATA (covers all 18 tables and all statuses/types)
-- =============================================================================

INSERT INTO CUSTOMERS
    (Customer_ID, National_ID, Full_Name, Date_Of_Birth, Email,
     Street, City, Governorate, Customer_Status, Registration_Date)
VALUES
    (1, '28403151201234', 'Ahmed Mohamed Sabry',   '1984-03-15', 'ahmed.sabry@example.com',
     '7 Abbas El Akkad St',            'Cairo',      'Cairo',      'Active',    '2024-03-10'),
    (2, '29011201502345', 'Mona Ibrahim El-Sayed', '1990-11-20', 'mona.elsayed@example.com',
     '22 Port Said St, Sidi Gaber',    'Alexandria', 'Alexandria', 'Active',    '2025-06-28'),
    (3, '29807251203456', 'Kareem Hassan Mostafa', '1998-07-25', 'kareem.mostafa@example.com',
     '5 El Hosary St, 6th of October', 'Giza',       'Giza',       'Suspended', '2023-09-05'),
    (4, '29504101604567', 'Salma Mahmoud Nabil',   '1995-04-10', 'salma.nabil@example.com',
     '14 El Geish St',                 'Mansoura',   'Dakahlia',   'Active',    '2025-01-15'),
    (5, '27912011205678', 'Tarek Youssef Mansour', '1979-12-01', NULL,
     NULL,                             'Tanta',      'Gharbia',    'Closed',    '2022-05-20');

INSERT INTO CUSTOMER_CONTACT_NUMBERS (Customer_ID, Contact_Number)
VALUES
    (1, '01012345678'),
    (1, '01555001122'),
    (2, '01198765432'),
    (3, '01276543210'),
    (4, '01099887766'),
    (5, '01211223344');

INSERT INTO BRANCHES (Branch_ID, Branch_Name, City, Address_Line, Phone_Number)
VALUES
    (1, 'Mohandessin Branch', 'Giza',
     '12 Gameat El Dowal El Arabeya St, Mohandessin', '0233456789'),
    (2, 'Smouha Branch', 'Alexandria',
     '45 Victor Emanuel Square, Smouha', '0342567890'),
    (3, 'Nasr City Branch', 'Cairo',
     '88 Makram Ebeid St, Nasr City', '0222745612');

INSERT INTO EMPLOYEES
    (Employee_ID, Branch_ID, Full_Name, Phone_Number, Job_Role, Hire_Date, Employee_Status)
VALUES
    (1, 1, 'Hoda Abdel-Rahman Fathy', '01000112233', 'Branch Manager',         '2019-05-12', 'Active'),
    (2, 1, 'Mostafa Adel Kamal',      '01111223344', 'Customer Service Agent', '2022-08-01', 'Active'),
    (3, 2, 'Nourhan Tarek Zaki',      '01222334455', 'Sales Representative',   '2023-02-20', 'Active'),
    (4, 3, 'Omar Sherif Hassan',      '01511223344', 'Technical Support',      '2021-11-10', 'On_Leave'),
    (5, 3, 'Yasser Gamal Eldin',      NULL,          'Sales Representative',   '2020-03-01', 'Terminated');

INSERT INTO MOBILE_LINES
    (Line_ID, Customer_ID, Line_Status, Activation_Date, Deactivation_Date)
VALUES
    (1, 1, 'Active',      '2024-03-15', NULL),
    (2, 2, 'Active',      '2025-07-01', NULL),
    (3, 3, 'Suspended',   '2023-09-10', NULL),
    (4, 4, 'Active',      '2025-02-01', NULL),
    (5, 5, 'Deactivated', '2022-06-01', '2025-08-15');

INSERT INTO PHONE_NUMBERS (Number_ID, Phone_Number, Number_Status)
VALUES
    (1, '01012345678', 'Assigned'),
    (2, '01198765432', 'Assigned'),
    (3, '01098765432', 'Retired'),
    (4, '01276543210', 'Assigned'),
    (5, '01099887766', 'Assigned'),
    (6, '01211223344', 'Retired'),
    (7, '01234567890', 'Available'),
    (8, '01555123456', 'Reserved');

INSERT INTO SIM_CARDS
    (SIM_ID, ICCID, SIM_Type, SIM_Status, Activation_Date)
VALUES
    (1, '8920101234567890123456', 'Physical', 'Retired',   '2024-03-15'),
    (2, '8920101234567890123463', 'Physical', 'Active',    '2025-10-01'),
    (3, '8920101234567890123470', 'eSIM',     'Active',    '2025-07-01'),
    (4, '8920101234567890123487', 'Physical', 'Suspended', '2023-09-10'),
    (5, '8920101234567890123494', 'eSIM',     'Active',    '2025-02-01'),
    (6, '8920101234567890123500', 'Physical', 'Retired',   '2022-06-01'),
    (7, '8920101234567890123517', 'Physical', 'Available', NULL),
    (8, '8920101234567890123524', 'eSIM',     'Available', NULL);

INSERT INTO NUMBER_ASSIGNMENTS
    (Assignment_ID, Line_ID, Number_ID, Start_Date, End_Date)
VALUES
    (1, 1, 3, '2024-03-15', '2025-09-30'),
    (2, 1, 1, '2025-10-01', NULL),
    (3, 2, 2, '2025-07-01', NULL),
    (4, 3, 4, '2023-09-10', NULL),
    (5, 4, 5, '2025-02-01', NULL),
    (6, 5, 6, '2022-06-01', '2025-08-15');

INSERT INTO SIM_ASSIGNMENTS
    (Assignment_ID, Line_ID, SIM_ID, Start_Date, End_Date)
VALUES
    (1, 1, 1, '2024-03-15', '2025-09-30'),
    (2, 1, 2, '2025-10-01', NULL),
    (3, 2, 3, '2025-07-01', NULL),
    (4, 3, 4, '2023-09-10', NULL),
    (5, 4, 5, '2025-02-01', NULL),
    (6, 5, 6, '2022-06-01', '2025-08-15');

INSERT INTO SERVICE_TYPES
    (Service_Type_ID, Service_Name, Unit_Label, Default_Unit_Price, Is_Active)
VALUES
    (1, 'Voice Minutes',         'minute', 0.1500, TRUE),
    (2, 'SMS',                   'SMS',    0.2500, TRUE),
    (3, 'Data MB',               'MB',     0.0200, TRUE),
    (4, 'International Minutes', 'minute', 3.5000, FALSE);

INSERT INTO PLANS
    (Plan_ID, Plan_Code, Plan_Name, Plan_Category, Plan_Coverage, Plan_Type, Plan_Price, Validity_Days, Is_Active)
VALUES
    (1, 'PLN-TALK-300',   'Nile Talk 300',    'Basic', 'Domestic',       'Voice',  45.00, 30, TRUE),
    (2, 'PLN-DATA-2000',  'Nile Data 2000',   'Basic', 'Domestic',       'Data',   60.00, 30, TRUE),
    (3, 'PLN-COMBO-SUP',  'Nile Super Combo', 'Basic', 'International',  'Bundle', 120.00, 30, TRUE),
    (4, 'PLN-TALK-LEG',   'Nile Talk 300 (Legacy)', 'AddOn', 'Domestic', 'Voice',  35.00, 30, FALSE);

INSERT INTO PLAN_ALLOWANCES
    (Plan_ID, Service_Type_ID, Included_Units, Extra_Unit_Price)
VALUES
    (1, 1,  300.00, 0.1200),
    (1, 2,  100.00, 0.2000),
    (2, 3, 2000.00, 0.0120),
    (2, 2,   50.00, 0.2200),
    (3, 1,  500.00, 0.1000),
    (3, 2,  200.00, 0.1500),
    (3, 3, 5000.00, 0.0100),
    (4, 1,  300.00, 0.1000);

INSERT INTO TRANSACTIONS
    (Transaction_ID, Line_ID, Transaction_Type, Amount, Transaction_Datetime,
     Payment_Method, Transaction_Status, Recharge_Serial)
VALUES
    ( 1, 1, 'Recharge',      100.00, '2026-11-01 09:15:00', 'Voucher',       'Completed', 'RC-2026-0001'),
    ( 2, 1, 'Recharge',       50.00, '2026-11-20 18:40:00', 'Cash',          'Completed', 'RC-2026-0002'),
    ( 3, 1, 'Plan_Purchase',  45.00, '2026-11-21 10:05:00', 'Wallet',        'Completed', NULL),
    ( 4, 1, 'Usage_Debit',     3.00, '2026-11-24 07:45:00', NULL,            'Completed', NULL),
    ( 5, 1, 'Usage_Debit',     5.00, '2026-11-25 21:10:00', NULL,            'Completed', NULL),
    ( 6, 2, 'Recharge',       75.00, '2026-11-25 12:30:00', 'Card',          'Completed', 'RC-2026-0003'),
    ( 7, 2, 'Recharge',       25.00, '2026-11-26 14:00:00', 'Bank_Transfer', 'Failed',    'RC-2026-0004'),
    ( 8, 3, 'Recharge',       40.00, '2026-10-01 11:00:00', 'Cash',          'Completed', 'RC-2026-0005'),
    ( 9, 3, 'Plan_Purchase',  35.00, '2026-10-01 11:05:00', 'Wallet',        'Completed', NULL),
    (10, 3, 'Recharge',       30.00, '2026-10-15 16:20:00', 'Card',          'Reversed',  'RC-2026-0006'),
    (11, 4, 'Recharge',      200.00, '2026-11-10 10:00:00', 'Bank_Transfer', 'Completed', 'RC-2026-0007'),
    (12, 4, 'Plan_Purchase', 120.00, '2026-11-10 10:10:00', 'Wallet',        'Completed', NULL),
    (13, 4, 'Plan_Purchase',  60.00, '2026-11-12 09:00:00', 'Wallet',        'Completed', NULL),
    (14, 4, 'Recharge',       50.00, '2026-12-01 15:30:00', 'Card',          'Pending',   'RC-2026-0008'),
    (15, 5, 'Recharge',       20.00, '2025-07-01 09:00:00', 'Voucher',       'Completed', 'RC-2025-0009'),
    (16, 5, 'Usage_Debit',     1.50, '2025-07-10 13:00:00', NULL,            'Completed', NULL);

INSERT INTO SUBSCRIPTIONS
    (Subscription_ID, Line_ID, Plan_ID, Purchase_Transaction_ID,
     Start_Date, End_Date, Subscription_Status)
VALUES
    (1, 1, 1,  3, '2026-11-21', '2026-12-21', 'Active'),
    (2, 3, 4,  9, '2026-10-01', '2026-10-31', 'Expired'),
    (3, 4, 3, 12, '2026-11-10', '2026-12-10', 'Active'),
    (4, 4, 2, 13, '2026-11-12', '2026-12-12', 'Cancelled');

INSERT INTO USAGE_RECORDS
    (Usage_ID, Line_ID, Service_Type_ID, Subscription_ID, Usage_Event_Ref,
     Usage_Datetime, Consumed_Units, Network_Type)
VALUES
    (1, 1, 1,    1, 'EVT-20261122-0001', '2026-11-22 08:30:00',  300.00, '4G'),
    (2, 1, 2,    1, 'EVT-20261123-0002', '2026-11-23 19:05:00',   40.00, NULL),
    (3, 1, 1, NULL, 'EVT-20261124-0003', '2026-11-24 07:45:00',   25.00, '4G'),
    (4, 1, 3, NULL, 'EVT-20261125-0004', '2026-11-25 21:10:00',  250.00, '5G'),
    (5, 3, 1,    2, 'EVT-20261005-0005', '2026-10-05 14:20:00',  120.00, '3G'),
    (6, 4, 3,    3, 'EVT-20261115-0006', '2026-11-15 20:00:00', 1500.00, '5G'),
    (7, 4, 1,    3, 'EVT-20261118-0007', '2026-11-18 11:10:00',   90.00, '4G'),
    (8, 5, 1, NULL, 'EVT-20250710-0008', '2025-07-10 13:00:00',   10.00, '2G');

INSERT INTO USAGE_CHARGES (Usage_ID, Transaction_ID)
VALUES
    (3,  4),
    (4,  5),
    (8, 16);

INSERT INTO SUPPORT_TICKETS
    (Ticket_ID, Customer_ID, Line_ID, Employee_ID, Category, Priority,
     Ticket_Status, Subject, Description, Created_Datetime, Closed_Datetime)
VALUES
    (1, 1, 1,    2, 'Billing',         'High',   'Resolved',
     'Unexpected data charges on 01012345678',
     'Customer reports 250 MB charged to balance although plan was active.',
     '2026-11-26 09:20:00', NULL),
    (2, 2, 2,    3, 'Recharge',        'Urgent', 'Open',
     'Failed bank transfer recharge',
     'Customer tried recharging 25.00 EGP via Bank_Transfer and transaction failed.',
     '2026-11-26 14:15:00', NULL),
    (3, 3, 3,    1, 'Line_Suspension', 'Medium', 'In_Progress',
     'Request to reactivate suspended line',
     'Customer requested review for line 01276543210 suspension.',
     '2026-11-28 10:00:00', NULL),
    (4, 5, NULL, NULL, 'Account',      'Low',    'Closed',
     'Account closure confirmation',
     'Customer requested closure confirmation for deactivated account.',
     '2025-08-15 12:00:00', '2025-08-16 09:30:00');

INSERT INTO TICKET_UPDATES
    (Ticket_ID, Update_No, Employee_ID, Update_Datetime, Old_Status, New_Status, Description)
VALUES
    (1, 1, 2, '2026-11-26 09:20:00', NULL,          'Open',
     'Ticket logged at the Mohandessin branch counter.'),
    (1, 2, 2, '2026-11-26 10:05:00', 'Open',        'In_Progress',
     'Confirmed 250 MB event on 25 Nov outside voice/SMS plan.'),
    (1, 3, 1, '2026-11-27 11:45:00', 'In_Progress', 'Resolved',
     'Explained default rate 0.0200/MB; customer accepted the charge.'),
    (2, 1, 3, '2026-11-26 14:15:00', NULL,          'Open',
     'Escalated failed bank transfer RC-2026-0004 to billing.'),
    (3, 1, 2, '2026-11-28 10:00:00', NULL,          'Open',
     'Received reactivation request at branch.'),
    (3, 2, 1, '2026-11-28 13:30:00', 'Open',        'In_Progress',
     'Verifying customer national ID and outstanding balance.'),
    (4, 1, 1, '2025-08-15 12:00:00', NULL,          'Open',
     'Account closure ticket opened.'),
    (4, 2, 1, '2025-08-16 09:30:00', 'Open',        'Closed',
     'Line deactivated and closure notice issued.');

-- =============================================================================
-- DISPLAY & VERIFICATION QUERIES (13 queries showing ALL columns & tables)
-- =============================================================================

-- Q1. Row count summary across all 18 tables
SELECT 'CUSTOMERS'                AS Table_Name, COUNT(*) AS Row_Count FROM CUSTOMERS
UNION ALL SELECT 'CUSTOMER_CONTACT_NUMBERS', COUNT(*) FROM CUSTOMER_CONTACT_NUMBERS
UNION ALL SELECT 'BRANCHES',                 COUNT(*) FROM BRANCHES
UNION ALL SELECT 'EMPLOYEES',                COUNT(*) FROM EMPLOYEES
UNION ALL SELECT 'MOBILE_LINES',             COUNT(*) FROM MOBILE_LINES
UNION ALL SELECT 'PHONE_NUMBERS',            COUNT(*) FROM PHONE_NUMBERS
UNION ALL SELECT 'SIM_CARDS',                COUNT(*) FROM SIM_CARDS
UNION ALL SELECT 'NUMBER_ASSIGNMENTS',       COUNT(*) FROM NUMBER_ASSIGNMENTS
UNION ALL SELECT 'SIM_ASSIGNMENTS',          COUNT(*) FROM SIM_ASSIGNMENTS
UNION ALL SELECT 'SERVICE_TYPES',            COUNT(*) FROM SERVICE_TYPES
UNION ALL SELECT 'PLANS',                    COUNT(*) FROM PLANS
UNION ALL SELECT 'PLAN_ALLOWANCES',          COUNT(*) FROM PLAN_ALLOWANCES
UNION ALL SELECT 'TRANSACTIONS',             COUNT(*) FROM TRANSACTIONS
UNION ALL SELECT 'SUBSCRIPTIONS',            COUNT(*) FROM SUBSCRIPTIONS
UNION ALL SELECT 'USAGE_RECORDS',            COUNT(*) FROM USAGE_RECORDS
UNION ALL SELECT 'USAGE_CHARGES',            COUNT(*) FROM USAGE_CHARGES
UNION ALL SELECT 'SUPPORT_TICKETS',          COUNT(*) FROM SUPPORT_TICKETS
UNION ALL SELECT 'TICKET_UPDATES',           COUNT(*) FROM TICKET_UPDATES;

-- Q2. Customers (ALL columns + contact numbers list + lines count)
SELECT  c.Customer_ID,
        c.National_ID,
        c.Full_Name,
        c.Date_Of_Birth,
        c.Email,
        c.Street,
        c.City,
        c.Governorate,
        c.Customer_Status,
        c.Registration_Date,
        GROUP_CONCAT(DISTINCT cc.Contact_Number ORDER BY cc.Contact_Number SEPARATOR ', ') AS Contact_Numbers_List,
        COUNT(DISTINCT cc.Contact_Number) AS Contact_Numbers_Count,
        COUNT(DISTINCT l.Line_ID)         AS `Lines`
FROM CUSTOMERS c
LEFT JOIN CUSTOMER_CONTACT_NUMBERS cc ON cc.Customer_ID = c.Customer_ID
LEFT JOIN MOBILE_LINES l             ON l.Customer_ID  = c.Customer_ID
GROUP BY c.Customer_ID, c.National_ID, c.Full_Name, c.Date_Of_Birth, c.Email,
         c.Street, c.City, c.Governorate, c.Customer_Status, c.Registration_Date
ORDER BY c.Customer_ID;

-- Q3. Branches and staff (ALL columns)
SELECT  b.Branch_ID,
        b.Branch_Name,
        b.City         AS Branch_City,
        b.Address_Line AS Branch_Address,
        b.Phone_Number AS Branch_Phone,
        e.Employee_ID,
        e.Full_Name    AS Employee_Name,
        e.Phone_Number AS Employee_Phone,
        e.Job_Role,
        e.Hire_Date,
        e.Employee_Status
FROM BRANCHES b
LEFT JOIN EMPLOYEES e ON e.Branch_ID = b.Branch_ID
ORDER BY b.Branch_ID, e.Employee_ID;

-- Q4. Mobile lines with current active Phone Number and SIM Card
SELECT  l.Line_ID,
        l.Customer_ID,
        c.Full_Name AS Customer_Name,
        l.Line_Status,
        l.Activation_Date,
        l.Deactivation_Date,
        pn.Phone_Number AS Current_Number,
        sc.ICCID        AS Current_SIM_ICCID,
        sc.SIM_Type
FROM MOBILE_LINES l
JOIN CUSTOMERS c ON c.Customer_ID = l.Customer_ID
LEFT JOIN NUMBER_ASSIGNMENTS na ON na.Line_ID = l.Line_ID AND na.End_Date IS NULL
LEFT JOIN PHONE_NUMBERS pn      ON pn.Number_ID = na.Number_ID
LEFT JOIN SIM_ASSIGNMENTS sa    ON sa.Line_ID = l.Line_ID AND sa.End_Date IS NULL
LEFT JOIN SIM_CARDS sc          ON sc.SIM_ID = sa.SIM_ID
ORDER BY l.Line_ID;

-- Q5. Full Number and SIM assignment history (Open vs Closed)
SELECT  'Number' AS Assignment_Type,
        a.Assignment_ID,
        a.Line_ID,
        a.Number_ID     AS Item_ID,
        pn.Phone_Number AS Assigned_Item,
        a.Start_Date,
        a.End_Date,
        CASE WHEN a.End_Date IS NULL THEN 'Open' ELSE 'Closed' END AS State
FROM NUMBER_ASSIGNMENTS a
JOIN PHONE_NUMBERS pn ON pn.Number_ID = a.Number_ID
UNION ALL
SELECT  'SIM',
        a.Assignment_ID,
        a.Line_ID,
        a.SIM_ID,
        sc.ICCID,
        a.Start_Date,
        a.End_Date,
        CASE WHEN a.End_Date IS NULL THEN 'Open' ELSE 'Closed' END
FROM SIM_ASSIGNMENTS a
JOIN SIM_CARDS sc ON sc.SIM_ID = a.SIM_ID
ORDER BY Assignment_Type, Line_ID, Start_Date;

-- Q6. Inventory status of Phone Numbers & SIM Cards (ALL columns)
SELECT  'Phone_Number' AS Asset_Type,
        Number_ID      AS Asset_ID,
        Phone_Number   AS Identifier,
        NULL           AS SIM_Type,
        Number_Status  AS Status,
        NULL           AS Activation_Date
FROM PHONE_NUMBERS
UNION ALL
SELECT  'SIM_Card',
        SIM_ID,
        ICCID,
        SIM_Type,
        SIM_Status,
        Activation_Date
FROM SIM_CARDS
ORDER BY Asset_Type, Asset_ID;

-- Q7. All Service Types (including inactive services)
SELECT  Service_Type_ID,
        Service_Name,
        Unit_Label,
        Default_Unit_Price,
        Is_Active
FROM SERVICE_TYPES
ORDER BY Service_Type_ID;

-- Q8. Plans catalog with service allowances & pricing
SELECT  p.Plan_ID,
        p.Plan_Name,
        p.Plan_Type,
        p.Plan_Price,
        p.Validity_Days,
        p.Is_Active AS Plan_Active,
        st.Service_Type_ID,
        st.Service_Name,
        pa.Included_Units,
        st.Unit_Label,
        pa.Extra_Unit_Price,
        st.Default_Unit_Price
FROM PLANS p
JOIN PLAN_ALLOWANCES pa ON pa.Plan_ID = p.Plan_ID
JOIN SERVICE_TYPES st   ON st.Service_Type_ID = pa.Service_Type_ID
ORDER BY p.Plan_ID, st.Service_Type_ID;

-- Q9. Subscriptions and remaining allowance per service (ALL columns)
SELECT  s.Subscription_ID,
        s.Line_ID,
        c.Full_Name AS Customer_Name,
        s.Plan_ID,
        p.Plan_Name,
        s.Purchase_Transaction_ID,
        s.Start_Date,
        s.End_Date,
        s.Subscription_Status,
        st.Service_Name,
        pa.Included_Units,
        COALESCE(SUM(u.Consumed_Units), 0)                     AS Used_From_Allowance,
        pa.Included_Units - COALESCE(SUM(u.Consumed_Units), 0) AS Remaining_Units
FROM SUBSCRIPTIONS s
JOIN MOBILE_LINES l     ON l.Line_ID = s.Line_ID
JOIN CUSTOMERS c        ON c.Customer_ID = l.Customer_ID
JOIN PLANS p            ON p.Plan_ID = s.Plan_ID
JOIN PLAN_ALLOWANCES pa ON pa.Plan_ID = s.Plan_ID
JOIN SERVICE_TYPES st   ON st.Service_Type_ID = pa.Service_Type_ID
LEFT JOIN USAGE_RECORDS u
       ON u.Subscription_ID = s.Subscription_ID
      AND u.Service_Type_ID = pa.Service_Type_ID
GROUP BY s.Subscription_ID, s.Line_ID, c.Full_Name, s.Plan_ID, p.Plan_Name,
         s.Purchase_Transaction_ID, s.Start_Date, s.End_Date, s.Subscription_Status,
         st.Service_Type_ID, st.Service_Name, pa.Included_Units
ORDER BY s.Subscription_ID, st.Service_Type_ID;

-- Q10. All transactions (Completed, Failed, Reversed, Pending)
SELECT  t.Transaction_ID,
        t.Line_ID,
        c.Full_Name AS Customer_Name,
        t.Transaction_Type,
        t.Amount,
        t.Payment_Method,
        t.Transaction_Status,
        t.Recharge_Serial,
        t.Transaction_Datetime
FROM TRANSACTIONS t
JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
JOIN CUSTOMERS c    ON c.Customer_ID = l.Customer_ID
ORDER BY t.Transaction_ID;

-- Q11. Current Balance per line (computed strictly from Completed transactions)
SELECT  l.Line_ID,
        c.Full_Name AS Customer_Name,
        l.Line_Status,
        COALESCE(SUM(CASE WHEN t.Transaction_Type = 'Recharge'      THEN t.Amount ELSE 0 END), 0.00) AS Recharged,
        COALESCE(SUM(CASE WHEN t.Transaction_Type = 'Plan_Purchase' THEN t.Amount ELSE 0 END), 0.00) AS Plans_Bought,
        COALESCE(SUM(CASE WHEN t.Transaction_Type = 'Usage_Debit'   THEN t.Amount ELSE 0 END), 0.00) AS Usage_Debits,
        COALESCE(SUM(CASE WHEN t.Transaction_Type = 'Recharge'      THEN  t.Amount
                          WHEN t.Transaction_Type = 'Plan_Purchase' THEN -t.Amount
                          WHEN t.Transaction_Type = 'Usage_Debit'   THEN -t.Amount
                          ELSE 0 END), 0.00)                                                         AS Balance
FROM MOBILE_LINES l
JOIN CUSTOMERS c ON c.Customer_ID = l.Customer_ID
LEFT JOIN TRANSACTIONS t
       ON t.Line_ID = l.Line_ID
      AND t.Transaction_Status = 'Completed'
GROUP BY l.Line_ID, c.Full_Name, l.Line_Status
ORDER BY l.Line_ID;

-- Q12. Usage records & payer breakdown (ALL columns)
SELECT  u.Usage_ID,
        u.Line_ID,
        u.Service_Type_ID,
        st.Service_Name,
        u.Usage_Event_Ref,
        u.Consumed_Units,
        u.Network_Type,
        CASE WHEN u.Subscription_ID IS NULL THEN 'Charged to balance'
             ELSE 'Covered by allowance' END AS Payer,
        u.Subscription_ID,
        uc.Transaction_ID AS Debit_Transaction_ID,
        t.Amount          AS Debit_Amount,
        u.Usage_Datetime
FROM USAGE_RECORDS u
JOIN SERVICE_TYPES st      ON st.Service_Type_ID = u.Service_Type_ID
LEFT JOIN USAGE_CHARGES uc ON uc.Usage_ID = u.Usage_ID
LEFT JOIN TRANSACTIONS t   ON t.Transaction_ID = uc.Transaction_ID
ORDER BY u.Usage_ID;

-- Q13. Support tickets with full update history (ALL columns)
SELECT  t.Ticket_ID,
        t.Customer_ID,
        c.Full_Name   AS Customer_Name,
        t.Line_ID,
        t.Category,
        t.Priority,
        t.Ticket_Status,
        t.Subject,
        t.Description AS Ticket_Description,
        t.Created_Datetime,
        t.Closed_Datetime,
        e_assigned.Full_Name AS Assigned_Employee,
        tu.Update_No,
        tu.Old_Status,
        tu.New_Status,
        tu.Update_Datetime,
        e_updater.Full_Name  AS Updated_By,
        tu.Description       AS Update_Note
FROM SUPPORT_TICKETS t
JOIN CUSTOMERS c               ON c.Customer_ID = t.Customer_ID
LEFT JOIN EMPLOYEES e_assigned ON e_assigned.Employee_ID = t.Employee_ID
LEFT JOIN TICKET_UPDATES tu    ON tu.Ticket_ID = t.Ticket_ID
LEFT JOIN EMPLOYEES e_updater  ON e_updater.Employee_ID = tu.Employee_ID
ORDER BY t.Ticket_ID, tu.Update_No;

-- =============================================================================
-- Rules SQL cannot enforce declaratively (B1 to B8)
-- =============================================================================
-- B1  One payer per usage row: an allowance or one USAGE_CHARGES row, never both - application code.
-- B2  Line agreement across a usage row, its subscription and its debit - application code.
-- B3  One open assignment per line, per number and per SIM (End_Date IS NULL) - application code.
-- B4  A subscription's purchase transaction must be a Plan_Purchase on its own line - application code.
-- B5  A plan needs at least one PLAN_ALLOWANCES row - application code.
-- B6  A sold plan is frozen: a price change is a new PLANS row - application code.
-- B7  Price when an allowance runs out: the active subscription's Extra_Unit_Price, else SERVICE_TYPES.Default_Unit_Price - read at charge time, application code.
-- B8  Balance and remaining units are computed, never stored - no column holds them.
-- =============================================================================
